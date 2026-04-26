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
 * Get only booked time slots for a given date.
 * Returns times in display format ("9:00 AM").
 */
export async function getBookedTimeSlots(date: string): Promise<string[]> {
    const { data, error } = await supabase
        .from('appointment')
        .select('appointment_time')
        .eq('appointment_date', date)

    if (error) {
        console.error('Error fetching booked slots:', error)
        return []
    }

    return (data || []).map((a) => toDisplayTime(a.appointment_time))
}

/**
 * Create a new appointment (with slot conflict check).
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

    // Check if the slot is already taken
    const { data: existing, error: checkError } = await supabase
        .from('appointment')
        .select('appointment_id')
        .eq('appointment_date', data.appointment_date)
        .eq('appointment_time', dbTime)
        .limit(1)

    if (checkError) {
        console.error('Error checking slot:', checkError.message)
        throw new Error('CHECK_FAILED')
    }

    if (existing && existing.length > 0) {
        throw new Error('SLOT_TAKEN')
    }

    const { error: insertError } = await supabase
        .from('appointment')
        .insert({
            patient_name: data.patient_name,
            patient_email: data.patient_email,
            phone_number: data.phone_number,
            appointment_date: data.appointment_date,
            appointment_time: dbTime,
            purpose: data.purpose || '',
        })

    if (insertError) {
        console.error('Error creating appointment:', insertError)
        throw new Error('INSERT_FAILED')
    }
}

/**
 * Check if all time slots are booked for a date.
 */
export async function isDateFullyBooked(
    date: string,
    allTimeSlots: string[]
): Promise<boolean> {
    const bookedSlots = await getBookedTimeSlots(date)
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
    time_slot: string | null  // null = entire day
}

export async function getUnavailableSlots(date: string): Promise<UnavailableSlot[]> {
    const { data, error } = await supabase
        .from('unavailable_slots')
        .select('id, date, time_slot')
        .eq('date', date)

    if (error) {
        console.error('Error fetching unavailable slots:', error.message)
        return []
    }
    return data || []
}
