// ─── Send Booking Confirmation SMS ──────────────────────────

export async function sendBookingConfirmationSms(
    patientName: string,
    patientPhone: string,
    appointmentDate: string,
    appointmentTime: string
): Promise<boolean> {
    try {
        const res = await fetch('/api/send-sms', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                type: 'booking_confirmation',
                patientName,
                patientPhone,
                appointmentDate,
                appointmentTime,
            }),
        })

        if (!res.ok) {
            console.error('SMS send failed with status:', res.status)
            return false
        }

        console.log('Booking confirmation SMS sent successfully')
        return true
    } catch (err) {
        console.error('Error sending booking confirmation SMS:', err)
        return false
    }
}
