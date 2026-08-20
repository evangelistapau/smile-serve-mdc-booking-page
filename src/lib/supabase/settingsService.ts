import { supabase } from './client'

// ─── Types ───────────────────────────────────────────────────

export interface AccountInfo {
    mobileNumber: string
    telephoneNumber: string
    address: string
    dentist: string[]
}

// ─── Account Info (public — reads from account_settings) ─────

export async function getAccountInfo(): Promise<AccountInfo | null> {
    const { data: settings, error } = await supabase
        .from('account_settings')
        .select('mobile_number, telephone_number, address, dentist')
        .limit(1)
        .single()

    if (error || !settings) {
        console.error('Error fetching account settings:', error?.message)
        return null
    }

    return {
        mobileNumber: settings.mobile_number || '',
        telephoneNumber: settings.telephone_number || '',
        address: settings.address || '',
        dentist: Array.isArray(settings?.dentist) ? settings.dentist : [],
    }
}

/**
 * Get dentist list combining account_settings and distinct dentist_name from appointments.
 * Fallback to default list if none found.
 */
export async function getDentistsList(): Promise<string[]> {
    const list: string[] = []

    try {
        const settings = await getAccountInfo()
        if (settings && Array.isArray(settings.dentist)) {
            settings.dentist.forEach((name) => {
                if (name && !list.includes(name)) list.push(name)
            })
        }

        const { data: apptDentists } = await supabase
            .from('appointment')
            .select('dentist_name')
            .not('dentist_name', 'is', null)

        if (apptDentists) {
            apptDentists.forEach((row) => {
                if (row.dentist_name && !list.includes(row.dentist_name)) {
                    list.push(row.dentist_name)
                }
            })
        }
    } catch (err) {
        console.error('Error fetching dentist list:', err)
    }

    if (list.length === 0) {
        return ['Dr. Larga', 'Dr. John']
    }

    return list
}
