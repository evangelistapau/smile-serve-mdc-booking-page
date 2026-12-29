import { supabase } from './client'
import { Appointment } from '@/types/appointment'

// ─── Time format converters ──────────────────────────────────
// Supabase `time` column stores "09:00:00" (24-hour)
// UI displays "9:00 AM" (12-hour)

/** Convert display time "9:00 AM" → DB time "09:00:00" */
export function toDbTime(display: string): string {
    const [timeStr, period] = display.split(' ')
    const [hours, minutes] = timeStr.split(':').map(Number)
    let h = hours
    if (period === 'PM' && hours !== 12) h += 12
    else if (period === 'AM' && hours === 12) h = 0
    return `${String(h).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00`
}

/** Convert DB time "09:00:00" → display time "9:00 AM" */
export function toDisplayTime(dbTime: string): string {
    const [hStr, mStr] = dbTime.split(':')
    let h = parseInt(hStr, 10)
    const m = mStr
    const period = h >= 12 ? 'PM' : 'AM'
    if (h === 0) h = 12
    else if (h > 12) h -= 12
    return `${h}:${m} ${period}`
}

/**
 * Get only booked time slots for a given date and dentist.
 * Returns times in display format ("9:00 AM").
 */
export async function getBookedTimeSlots(date: string, dentistName?: string): Promise<string[]> {
    let query = supabase
        .from('appointment')
        .select('appointment_time')
        .eq('appointment_date', date)

    if (dentistName) {
        query = query.eq('dentist_name', dentistName)
    }

    const { data, error } = await query

    if (error) {
        console.error('Error fetching booked slots:', error)
        return []
    }

    return (data || []).map((a) => toDisplayTime(a.appointment_time))
}

/**
 * Create a new appointment (with slot conflict check per dentist).
 * Accepts display-format time ("9:00 AM") and converts to DB format.
 */
export async function createAppointment(
    data: Omit<Appointment, 'appointment_id' | 'created_at'>
) {
    const dbTime = toDbTime(data.appointment_time)

    // Check booking limit: max 2 per day per phone number
    const { data: phoneBookings, error: limitError } = await supabase
        .from('appointment')
        .select('appointment_id')
        .eq('appointment_date', data.appointment_date)
        .eq('phone_number', data.phone_number)

    if (limitError) {
        console.error('Error checking booking limit:', limitError.message)
        throw new Error('CHECK_FAILED')
    }

    if (phoneBookings && phoneBookings.length >= 2) {
        throw new Error('BOOKING_LIMIT')
    }

    // Check if the slot is already taken for the selected dentist
    let slotQuery = supabase
        .from('appointment')
        .select('appointment_id')
        .eq('appointment_date', data.appointment_date)
        .eq('appointment_time', dbTime)

    if (data.dentist_name) {
        slotQuery = slotQuery.eq('dentist_name', data.dentist_name)
    }

    const { data: existing, error: checkError } = await slotQuery.limit(1)

    if (checkError) {
        console.error('Error checking slot:', checkError.message)
        throw new Error('CHECK_FAILED')
    }

    if (existing && existing.length > 0) {
        throw new Error('SLOT_TAKEN')
    }

    // Skip sending a "2 hours before" reminder if booked within 2 hours of the slot
    // (the patient already receives the immediate booking confirmation SMS).
    const apptTimeMs = new Date(`${data.appointment_date}T${dbTime}+08:00`).getTime()
    const isWithinTwoHours = !Number.isNaN(apptTimeMs) && apptTimeMs - Date.now() <= 2 * 60 * 60 * 1000

    const { error: insertError } = await supabase
        .from('appointment')
        .insert({
            patient_name: data.patient_name,
            patient_email: data.patient_email,
            phone_number: data.phone_number,
            appointment_date: data.appointment_date,
            appointment_time: dbTime,
            purpose: data.purpose || '',
            dentist_name: data.dentist_name || 'Dr. John',
            reminder_sent: isWithinTwoHours,
        })

    if (insertError) {
        console.error('Error creating appointment:', insertError)
        throw new Error('INSERT_FAILED')
    }
}

/**
 * Check if all time slots are booked for a date and dentist.
 */
export async function isDateFullyBooked(
    date: string,
    allTimeSlots: string[],
    dentistName?: string
): Promise<boolean> {
    const bookedSlots = await getBookedTimeSlots(date, dentistName)
    return bookedSlots.length >= allTimeSlots.length
}

/**
 * Check if the current time is past the last operating slot (for today only).
 */
export function isPastOperatingHours(date: Date, lastTimeSlot: string): boolean {
    const today = new Date()
    if (date.toDateString() !== today.toDateString()) return false

    const [time, period] = lastTimeSlot.split(' ')
    const [hours, minutes] = time.split(':').map(Number)
    let slotHour = hours

    if (period === 'PM' && hours !== 12) slotHour += 12
    else if (period === 'AM' && hours === 12) slotHour = 0

    const currentHour = today.getHours()
    const currentMinute = today.getMinutes()

    return currentHour > slotHour || (currentHour === slotHour && currentMinute > minutes)
}

// ─── Unavailable Slots ──────────────────────────────────────

export interface UnavailableSlot {
    id: string
    date: string
    time_slot: string | null      // null = entire day
    dentist_name: string | null   // null = applies to all dentists
}

/**
 * Fetch unavailable slots for a given date.
 * When dentistName is provided, returns:
 *   - rows explicitly for that dentist (dentist_name = dentistName)
 *   - rows that apply to all dentists (dentist_name IS NULL)
 * When dentistName is omitted, returns all rows for the date.
 */
export async function getUnavailableSlots(
    date: string,
    dentistName?: string | null
): Promise<UnavailableSlot[]> {
    const { data, error } = await supabase
        .from('unavailable_slots')
        .select('id, date, time_slot, dentist_name')
        .eq('date', date)

    if (error) {
        console.error('Error fetching unavailable slots:', error.message)
        return []
    }

    const rows: UnavailableSlot[] = data || []

    if (dentistName) {
        // Include rows for this specific dentist OR rows that apply to all dentists (null)
        return rows.filter(
            (s) => s.dentist_name === dentistName || s.dentist_name === null
        )
    }

    return rows
}

/**
 * Fetch unavailable slots for a date range (inclusive).
 * Accepts an optional dentistName filter (same NULL-inclusive logic as getUnavailableSlots).
 */
export async function getUnavailableSlotsForRange(
    startDate: string,
    endDate: string,
    dentistName?: string | null
): Promise<UnavailableSlot[]> {
    const { data, error } = await supabase
        .from('unavailable_slots')
        .select('id, date, time_slot, dentist_name')
        .gte('date', startDate)
        .lte('date', endDate)

    if (error) {
        console.error('Error fetching unavailable slots for range:', error.message)
        return []
    }

    const rows: UnavailableSlot[] = data || []

    if (dentistName) {
        return rows.filter(
            (s) => s.dentist_name === dentistName || s.dentist_name === null
        )
    }

    return rows
}

/**
 * Mark a date (or a specific time slot on a date) as unavailable.
 * @param date       - "YYYY-MM-DD"
 * @param timeSlot   - display-format time ("9:00 AM") or undefined/null for whole-day block
 * @param dentistName - which dentist this applies to; null/undefined = all dentists
 */
export async function setSlotUnavailable(
    date: string,
    timeSlot?: string | null,
    dentistName?: string | null
): Promise<void> {
    const payload: Record<string, unknown> = {
        date,
        time_slot: timeSlot ?? null,
        dentist_name: dentistName ?? null,
    }

    const { error } = await supabase.from('unavailable_slots').insert(payload)

    if (error) {
        console.error('Error setting slot unavailable:', error.message)
        throw new Error('SET_UNAVAILABLE_FAILED')
    }
}

/**
 * Remove an unavailability entry.
 * Matches on date + time_slot + dentist_name exactly.
 * Pass timeSlot = null to remove a whole-day block.
 * Pass dentistName = null to remove an "all dentists" block.
 */
export async function removeSlotUnavailable(
    date: string,
    timeSlot?: string | null,
    dentistName?: string | null
): Promise<void> {
    let query = supabase
        .from('unavailable_slots')
        .delete()
        .eq('date', date)

    if (timeSlot === null || timeSlot === undefined) {
        query = query.is('time_slot', null)
    } else {
        query = query.eq('time_slot', timeSlot)
    }

    if (dentistName === null || dentistName === undefined) {
        query = query.is('dentist_name', null)
    } else {
        query = query.eq('dentist_name', dentistName)
    }

    const { error } = await query

    if (error) {
        console.error('Error removing slot unavailability:', error.message)
        throw new Error('REMOVE_UNAVAILABLE_FAILED')
    }
}
