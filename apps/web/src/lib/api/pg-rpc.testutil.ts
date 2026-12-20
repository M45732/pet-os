import type pg from 'pg';

/**
 * Minimal stand-in for supabase-js `rpc` as service_role. PostgREST maps JSON
 * arrays onto array parameters such as `uuid[]` and objects onto `jsonb`, so
 * this looks up the parameter types and does the same.
 */
export function rpcOver(client: pg.Client) {
  const types = new Map<string, Map<string, string>>();
  async function argTypes(fn: string) {
    if (!types.has(fn)) {
      const res = await client.query(
        `select a.name, format_type(a.type, null) as type
         from pg_proc p, unnest(p.proargnames, p.proargtypes::oid[]) as a(name, type)
         where p.proname = $1 and p.pronamespace = 'public'::regnamespace`,
        [fn],
      );
      types.set(fn, new Map(res.rows.map((r: { name: string; type: string }) => [r.name, r.type])));
    }
    return types.get(fn)!;
  }
  return {
    rpc: (async (fn: string, args: Record<string, unknown>) => {
      const names = Object.keys(args);
      const typed = await argTypes(fn);
      const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
      const values = names.map((n) => {
        const v = args[n];
        if (Array.isArray(v) && typed.get(n)?.endsWith('[]')) return v;
        return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
      });
      try {
        await client.query('set role service_role');
        const res = await client.query(sql, values);
        return { data: res.rows[0]?.r ?? null, error: null };
      } catch (e) {
        return {
          data: null,
          error: {
            code: (e as { code?: string }).code ?? 'XX000',
            message: (e as Error).message ?? '',
          },
        };
      } finally {
        await client.query('reset role');
      }
    }) as unknown,
  };
}
