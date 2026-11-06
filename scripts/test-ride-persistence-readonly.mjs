import { readFileSync } from 'fs';
import { resolve } from 'path';

console.log('===============================================================');
console.log('🔍 PHASE 1: READ-ONLY DATABASE & PERSISTENCE VERIFICATION');
console.log('===============================================================\n');

// 1. Load Supabase credentials from quickora-web/.env
const envPath = resolve(process.cwd(), 'quickora-web/.env');
const envContent = readFileSync(envPath, 'utf8');

const getEnv = (key) => {
  const match = envContent.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim() : '';
};

const SB_URL = getEnv('EXPO_PUBLIC_SUPABASE_URL');
const SB_KEY = getEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY');

if (!SB_URL || !SB_KEY) {
  console.error('❌ Supabase credentials missing in quickora-web/.env');
  process.exit(1);
}

const { createClient } = await import('../node_modules/@supabase/supabase-js/dist/index.mjs');
const supabase = createClient(SB_URL, SB_KEY);

console.log('1. Checking connection to Supabase instance:', SB_URL);

// 2. Read-only schema check on public.rides
console.log('\n2. Inspecting public.rides table schema and columns...');
try {
  const { data, error } = await supabase
    .from('rides')
    .select('id, user_id, service_type, pickup_location, drop_location, pickup_address, drop_address, distance_km, fare, base_fare, distance_fare, status, details, otp_code, sender_phone, receiver_phone, created_at, updated_at')
    .limit(1);

  if (error) {
    console.error('❌ Error inspecting public.rides:', error.message, error.code, error.details);
  } else {
    console.log('✅ public.rides table is accessible.');
    console.log('   Records returned (limit 1):', data?.length);
    if (data && data.length > 0) {
      console.log('   Sample real record schema fields:');
      const sample = data[0];
      for (const k of Object.keys(sample)) {
        console.log(`     - ${k}: ${typeof sample[k]} (example: ${JSON.stringify(sample[k]).slice(0, 50)})`);
      }
    } else {
      console.log('   Table is accessible, currently 0 records visible to anon or empty.');
    }
  }
} catch (err) {
  console.error('❌ Unexpected exception querying public.rides:', err);
}

// 3. Inspect public.transport_fee_config
console.log('\n3. Inspecting public.transport_fee_config table...');
try {
  const { data, error } = await supabase
    .from('transport_fee_config')
    .select('*')
    .eq('is_active', true);

  if (error) {
    console.warn('⚠️ transport_fee_config notice:', error.message);
  } else {
    console.log('✅ transport_fee_config records loaded:', data?.length);
    data?.forEach(cfg => {
      console.log(`     - ${cfg.vehicle_type || cfg.service_type}: Base ₹${cfg.base_fee}, ₹${cfg.fee_per_km}/km, Min ₹${cfg.minimum_fare}`);
    });
  }
} catch (err) {
  console.warn('⚠️ transport_fee_config exception:', err);
}

// 4. Test RLS behavior for unauthenticated and authenticated queries
console.log('\n4. Checking RLS and read behavior on public.rides...');
try {
  // Querying with dummy user_id without auth
  const { data, error } = await supabase
    .from('rides')
    .select('id, user_id, status')
    .eq('user_id', '00000000-0000-0000-0000-000000000000');

  if (error) {
    console.log('   RLS on anon query error:', error.message);
  } else {
    console.log('   Anon query with user_id filter executed smoothly, returned:', data.length, 'rows');
  }
} catch (err) {
  console.log('   Exception on RLS test:', err);
}

// 5. Inspect public.rides indexes and constraints via rpc or schema if available
console.log('\n5. Inspecting local POIs table...');
try {
  const { data, error } = await supabase
    .from('local_pois')
    .select('name, lat, lng')
    .limit(3);

  if (!error && data) {
    console.log('✅ local_pois verified, sample:', data.map(p => p.name).join(', '));
  }
} catch {}

console.log('\nVerification script complete.');
