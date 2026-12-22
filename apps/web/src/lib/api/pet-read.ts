import type { PetActivityRow, PetRow, PetStateRow } from '@pet-agent/core';
import type { Database } from '@pet-agent/database';
import type { SupabaseClient } from '@supabase/supabase-js';

export type PetSnapshot = { pet: PetRow; state: PetStateRow; activities: PetActivityRow[] };

type ReadClient = Pick<SupabaseClient<Database>, 'from'>;

async function readPetOnce(client: ReadClient, userId: string): Promise<PetSnapshot | null> {
  const { data: pet, error } = await client
    .from('pets')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(`pet read failed: ${error.code}`);
  if (!pet) return null;
  const [stateRes, activitiesRes] = await Promise.all([
    client.from('pet_states').select('pet_id, state_version, state').eq('pet_id', pet.id).single(),
    client
      .from('pet_activities')
      .select('kind, source, started_at, ended_at')
      .eq('pet_id', pet.id)
      .order('started_at', { ascending: false })
      .limit(20),
  ]);
  if (stateRes.error) throw new Error(`pet state read failed: ${stateRes.error.code}`);
  if (activitiesRes.error) {
    throw new Error(`pet activities read failed: ${activitiesRes.error.code}`);
  }
  return {
    pet: pet as PetRow,
    state: stateRes.data as PetStateRow,
    activities: activitiesRes.data as PetActivityRow[],
  };
}

/**
 * The user's pet with snapshot and recent activities. pets and pet_states are read
 * separately; a command committing in between would mix versions, so retry until
 * both agree. Works with the user's client (RLS) and the service-role client.
 */
export async function readPetSnapshot(
  client: ReadClient,
  userId: string,
): Promise<PetSnapshot | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await readPetOnce(client, userId);
    if (!snapshot || snapshot.pet.state_version === snapshot.state.state_version) return snapshot;
  }
  throw new Error('pet read failed: inconsistent snapshot');
}
