import { createClient } from '@supabase/supabase-js';

const url = 'https://zoatdppograoxpgifhbl.supabase.co';
const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpvYXRkcHBvZ3Jhb3hwZ2lmaGJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5MDEwMzMsImV4cCI6MjA5MDQ3NzAzM30.2uanxlSn2zclvd5Be1yNzOymwKqvBXY0qkIigVMPCTQ';
const supabase = createClient(url, key);

async function inspectStores() {
  console.log('--- Inspecting public.stores with select(*) ---');
  const { data: stores, error: sErr } = await supabase
    .from('stores')
    .select('*')
    .limit(10);

  if (sErr) {
    console.error('Error stores select(*):', sErr);
  } else {
    console.log(`Found ${stores?.length} stores sample:`);
    if (stores && stores.length > 0) {
      console.log('Stores Columns:', Object.keys(stores[0]));
      stores.forEach(s => console.log(`- [${s.id}] "${s.name}" (type: ${s.store_type}, active: ${s.is_active}, rating: ${s.rating}, lat: ${s.latitude}, lng: ${s.longitude})`));
    }
  }

  console.log('\n--- Inspecting Grocery Stores specifically ---');
  const { data: groceryStores, error: gErr } = await supabase
    .from('stores')
    .select('*')
    .eq('store_type', 'grocery');

  if (gErr) {
    console.error('Error grocery stores:', gErr);
  } else {
    console.log(`Found ${groceryStores?.length} stores with store_type = "grocery":`);
    groceryStores?.forEach(s => {
      console.log(`- [${s.id}] "${s.name}" | active: ${s.is_active} | addr: ${s.address} | coords: (${s.latitude}, ${s.longitude})`);
    });
  }

  console.log('\n--- Inspecting Catalog Items for Grocery Stores ---');
  if (groceryStores && groceryStores.length > 0) {
    for (const gs of groceryStores) {
      const { data: items, error: iErr } = await supabase
        .from('catalog_items')
        .select('*')
        .eq('store_id', gs.id)
        .limit(10);

      console.log(`Store "${gs.name}" (${gs.id}) items count: ${items?.length || 0}`);
      if (items && items.length > 0) {
        console.log('   Catalog Item columns:', Object.keys(items[0]));
        items.forEach(it => console.log(`   * [${it.id}] ${it.name} - ₹${it.price} (cat_id: ${it.category_id}, avail: ${it.is_available})`));
      }
    }
  } else {
    console.log('No stores with store_type = "grocery" in stores table. Let us check all store_types present:');
    const { data: allTypes } = await supabase.from('stores').select('store_type, name, is_active');
    console.log('All stores in table:', allTypes);
  }
}

inspectStores();
