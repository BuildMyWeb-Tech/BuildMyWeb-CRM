import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/**
 * POST /api/whatsapp/qr/disconnect
 *
 * Requests a graceful disconnect of the QR WhatsApp connection.
 * Sets disconnect_requested_at on the whatsapp_accounts row.
 * The worker checks this on every heartbeat and calls provider.logout(),
 * which clears the session so the next connection requires a new QR scan.
 *
 * This is the ONLY way a session should be intentionally destroyed.
 * Worker crashes / network errors do NOT destroy the session.
 */
export async function POST() {
  try {
    const { supabase, accountId } = await requireRole('admin')

    // Use service-role client — RLS on whatsapp_accounts blocks user-auth updates
    void supabase // suppress unused warning
    const now = new Date().toISOString()
    const { data, error } = await supabaseAdmin()
      .from('whatsapp_accounts')
      .update({
        disconnect_requested_at: now,
        // Force state immediately so the UI reflects the disconnect even
        // when the worker is offline and cannot act on disconnect_requested_at.
        connection_state: 'LOGGED_OUT',
        status: 'disconnected',
        qr_data_uri: null,
        qr_generated_at: null,
        worker_instance_id: null,
        last_heartbeat_at: null,
        updated_at: now,
      })
      .eq('account_id', accountId)
      .eq('provider', 'qr')
      .select('id')
      .maybeSingle()

    if (error) {
      console.error('[qr/disconnect] update error:', error.message)
      return NextResponse.json({ error: 'Failed to request disconnect' }, { status: 500 })
    }

    if (!data) {
      return NextResponse.json({ error: 'No QR WhatsApp account found' }, { status: 404 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
