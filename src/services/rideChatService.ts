import { supabase } from '../config/supabase';

export interface RideChatMessage {
  id: string;
  ride_id: string;
  sender_id: string;
  sender_role: 'driver' | 'customer';
  message: string;
  created_at: string;
  is_read: boolean;
}

export interface RealtimeMessagePayload {
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new: RideChatMessage;
  old: Partial<RideChatMessage>;
}

const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 10_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Request timed out')), ms)
    ),
  ]);
}

function isRetryable(err: any): boolean {
  const msg: string = (err?.message ?? '').toLowerCase();
  const code: string = (err?.code ?? '').toLowerCase();
  return (
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('fetch') ||
    msg.includes('temporarily') ||
    code.includes('pgrst116') ||
    code.includes('pgrst117') ||
    code === '429' ||
    code === '503' ||
    code === '504'
  );
}

export class RideChatService {
  /**
   * Fetch chat history for an authorized ride.
   */
  static async getMessages(rideId: string): Promise<RideChatMessage[]> {
    if (!rideId) return [];

    try {
      const { data, error } = await supabase
        .from('messages')
        .select('*')
        .eq('ride_id', rideId)
        .order('created_at', { ascending: true });

      if (error) {
        console.warn('[RideChatService] getMessages error:', error.message);
        return [];
      }

      return (data || []) as RideChatMessage[];
    } catch (err: any) {
      console.warn('[RideChatService] getMessages exception:', err?.message);
      return [];
    }
  }

  /**
   * Send a chat message with timeout and retries matching Android ChatService.
   */
  static async sendMessage(
    rideId: string,
    senderId: string,
    senderRole: 'driver' | 'customer',
    message: string
  ): Promise<{ ok: boolean; error?: string; data?: RideChatMessage }> {
    const trimmed = message.trim();
    if (!trimmed) return { ok: false, error: 'Message cannot be empty' };
    if (!rideId || !senderId) return { ok: false, error: 'Missing ride or sender credentials' };

    // Quick offline check
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { ok: false, error: 'No internet connection. Message not sent.' };
    }

    let lastError = 'Unknown error';

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const { data, error } = await withTimeout(
          supabase
            .from('messages')
            .insert({
              ride_id: rideId,
              sender_id: senderId,
              sender_role: senderRole,
              message: trimmed,
            })
            .select()
            .single() as unknown as Promise<{ data: RideChatMessage | null; error: any }>,
          REQUEST_TIMEOUT_MS
        );

        if (error) {
          lastError = error.message;
          if (isRetryable(error) && attempt < MAX_RETRIES) {
            await new Promise(r => setTimeout(r, 100 * Math.pow(2, attempt - 1)));
            continue;
          }
          console.warn(`[RideChatService] sendMessage failed (attempt ${attempt}):`, error.message);
          return { ok: false, error: error.message };
        }

        return { ok: true, data: data || undefined };
      } catch (err: any) {
        lastError = err?.message ?? 'Unknown error';
        console.warn(`[RideChatService] sendMessage exception (attempt ${attempt}/${MAX_RETRIES}):`, lastError);

        if (attempt < MAX_RETRIES && isRetryable(err)) {
          await new Promise(r => setTimeout(r, 100 * Math.pow(2, attempt - 1)));
        } else {
          break;
        }
      }
    }

    return {
      ok: false,
      error: lastError.toLowerCase().includes('timeout')
        ? 'Request timed out. Please check your connection and try again.'
        : lastError.toLowerCase().includes('network') || lastError.toLowerCase().includes('fetch')
        ? 'Network error. Please try again.'
        : `Failed to send message: ${lastError}`,
    };
  }

  /**
   * Subscribe to real-time message changes (INSERT, UPDATE, DELETE) for a ride.
   */
  static subscribeToMessages(
    rideId: string,
    callback: (payload: RealtimeMessagePayload) => void
  ): () => void {
    const channelId = `ride_chat_${rideId}_${Math.random().toString(36).substring(7)}`;

    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter: `ride_id=eq.${rideId}` },
        (payload: any) => callback(payload as RealtimeMessagePayload)
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR') {
          console.warn('[RideChatService] Channel error for ride:', rideId);
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }

  /**
   * Mark unread messages as read for a given ride & recipient.
   */
  static async markAsRead(rideId: string, recipientId: string): Promise<void> {
    if (!rideId || typeof rideId !== 'string' || !rideId.trim()) return;
    if (!recipientId || typeof recipientId !== 'string' || !recipientId.trim()) return;

    try {
      const { error } = await supabase
        .from('messages')
        .update({ is_read: true })
        .eq('ride_id', rideId.trim())
        .neq('sender_id', recipientId.trim())
        .eq('is_read', false);

      if (error) {
        console.warn('[RideChatService] markAsRead error:', error.message);
      }
    } catch (err: any) {
      console.warn('[RideChatService] markAsRead exception:', err?.message);
    }
  }

  /**
   * Get unread message count for a ride.
   */
  static async getUnreadCount(rideId: string, userId: string): Promise<number> {
    if (!rideId || !userId) return 0;

    try {
      const { count, error } = await supabase
        .from('messages')
        .select('*', { count: 'exact', head: true })
        .eq('ride_id', rideId)
        .neq('sender_id', userId)
        .eq('is_read', false);

      if (!error && count !== null) {
        return count;
      }
      return 0;
    } catch {
      return 0;
    }
  }

  /**
   * Subscribe to unread count updates for a ride.
   */
  static subscribeToUnreadCount(
    rideId: string,
    userId: string,
    onCountChange: (count: number) => void
  ): () => void {
    if (!rideId || !userId) return () => {};

    let mounted = true;

    const refreshCount = async () => {
      const count = await RideChatService.getUnreadCount(rideId, userId);
      if (mounted) onCountChange(count);
    };

    refreshCount();

    const channelId = `unread_chat_${rideId}_${userId}_${Math.random().toString(36).substring(7)}`;
    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `ride_id=eq.${rideId}` },
        (payload: any) => {
          if (payload.new?.sender_id !== userId && mounted) {
            refreshCount();
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `ride_id=eq.${rideId}` },
        () => {
          if (mounted) refreshCount();
        }
      )
      .subscribe();

    return () => {
      mounted = false;
      supabase.removeChannel(channel);
    };
  }
}
