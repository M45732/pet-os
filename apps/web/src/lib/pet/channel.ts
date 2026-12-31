'use client';
import { useEffect, useRef } from 'react';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';

/**
 * Realtime hints of one pet. A page listens once, because Supabase allows one
 * channel per topic. `null` = (re)connected, so anything may have been missed.
 */
export function usePetChannel(
  petId: string | null,
  supabaseUrl: string,
  supabaseAnonKey: string,
  onHint: (event: string | null) => void,
) {
  const latest = useRef(onHint);
  useEffect(() => {
    latest.current = onHint;
  }, [onHint]);
  useEffect(() => {
    if (!petId) return;
    const supabase = createSupabaseBrowserClient(supabaseUrl, supabaseAnonKey);
    let cancelled = false;
    const channel = supabase.channel(`pet:${petId}`, { config: { private: true } });
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel
        // The hint carries no content; it only means: refetch.
        .on('broadcast', { event: '*' }, ({ event }) => latest.current(event))
        .subscribe((s) => {
          if (s === 'SUBSCRIBED') latest.current(null);
        });
    });
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [petId, supabaseUrl, supabaseAnonKey]);
}
