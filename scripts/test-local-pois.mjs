import { createClient } from '@supabase/supabase-js';
import { requireSupabaseEnv } from './_env.mjs';

const { url, key } = requireSupabaseEnv();
const supabase = createClient(url, key);

async function main() {
  const { data, error } = await supabase
    .from('local_pois')
    .select('id, name, name_ta, lat, lng, is_active')
    .order('name');

  if (error) {
    console.error('Error fetching local_pois:', error);
  } else {
    console.log('Total count:', data.length);
    const active = data.filter(d => d.is_active !== false);
    console.log('Active (or not false) count:', active.length);
    const strictlyActive = data.filter(d => d.is_active === true);
    console.log('Strictly true count:', strictlyActive.length);
    console.log('Sample rows:', data.slice(0, 10));
  }
}

main();
