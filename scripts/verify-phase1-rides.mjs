import { createClient } from '@supabase/supabase-js';

const url = 'https://zoatdppograoxpgifhbl.supabase.co';
const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpvYXRkcHBvZ3Jhb3hwZ2lmaGJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5MDEwMzMsImV4cCI6MjA5MDQ3NzAzM30.2uanxlSn2zclvd5Be1yNzOymwKqvBXY0qkIigVMPCTQ';
const supabase = createClient(url, key);

async function inspectRidesTable() {
  console.log('--- Phase 1: Inspecting public.rides table ---');

  // 1. Check existing rides schema by querying a sample row
  const { data: sampleRows, error: sampleErr } = await supabase
    .from('rides')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(3);

  if (sampleErr) {
    console.error('Error querying rides sample:', sampleErr);
  } else {
    console.log('Sample rows found:', sampleRows.length);
    if (sampleRows.length > 0) {
      console.log('Rides columns:', Object.keys(sampleRows[0]));
      console.log('Latest ride record example (sanitized):', {
        id: sampleRows[0].id,
        customer_id: sampleRows[0].customer_id ? '[PRESENT]' : '[NULL]',
        pickup_address: sampleRows[0].pickup_address,
        pickup_lat: sampleRows[0].pickup_lat,
        pickup_lng: sampleRows[0].pickup_lng,
        drop_address: sampleRows[0].drop_address,
        drop_lat: sampleRows[0].drop_lat,
        drop_lng: sampleRows[0].drop_lng,
        vehicle_type: sampleRows[0].vehicle_type,
        fare: sampleRows[0].fare,
        status: sampleRows[0].status,
        otp: sampleRows[0].otp ? '[PRESENT]' : '[NULL]',
        sender_phone: sampleRows[0].sender_phone,
        receiver_phone: sampleRows[0].receiver_phone,
        created_at: sampleRows[0].created_at,
      });
    }
  }

  // 2. Total count of rides in table
  const { count, error: countErr } = await supabase
    .from('rides')
    .select('*', { count: 'exact', head: true });

  console.log('Total rides in DB:', countErr ? countErr.message : count);

  // 3. Inspect recent ride statuses
  const { data: statusData, error: statusErr } = await supabase
    .from('rides')
    .select('status, vehicle_type, count()')
    .limit(10);
}

inspectRidesTable();

