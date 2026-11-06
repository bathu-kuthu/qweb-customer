import { readFileSync } from 'fs';
import { resolve } from 'path';

const envPath = resolve(process.cwd(), 'quickora-web/.env');
const envContent = readFileSync(envPath, 'utf8');

const getEnv = (key) => {
  const match = envContent.match(new RegExp(`^${key}=(.*)$`, 'm'));
  return match ? match[1].trim() : '';
};

const SB_URL = getEnv('EXPO_PUBLIC_SUPABASE_URL');
const SB_KEY = getEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY');

const { createClient } = await import('../node_modules/@supabase/supabase-js/dist/index.mjs');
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

