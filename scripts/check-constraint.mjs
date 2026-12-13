import { requireSupabaseEnv } from './_env.mjs';

const { url: SB_URL, key: SB_KEY } = requireSupabaseEnv();

const { createClient } = await import('@supabase/supabase-js');
const supabase = createClient(SB_URL, SB_KEY);

console.log('Inspecting check constraint rides_sender_phone_format...');

// Try to test what format is accepted by simulating validation rules
const phoneTests = [
  null,
  undefined,
  "",
  "+919876543210",
  "9876543210",
  "+91 98765 43210"
];

for (const p of phoneTests) {
  const clean10 = p ? p.replace(/\D/g, '').slice(-10) : null;
  console.log(`Input: ${JSON.stringify(p)} -> Clean 10 digits: ${JSON.stringify(clean10)} (Length: ${clean10?.length})`);
}

