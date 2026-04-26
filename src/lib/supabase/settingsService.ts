import { supabase } from './client'

// ─── Types ───────────────────────────────────────────────────

export interface AccountInfo {
    mobileNumber: string
    telephoneNumber: string
    address: string
}

// ─── Account Info (public — reads from account_settings) ─────

export async function getAccountInfo(): Promise<AccountInfo | null> {
    const { data: settings, error } = await supabase
        .from('account_settings')
        .select('mobile_number, telephone_number, address')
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
    }
}
