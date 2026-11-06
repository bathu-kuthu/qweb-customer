import { createClient } from '@supabase/supabase-js';

const url = 'https://zoatdppograoxpgifhbl.supabase.co';
const key = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpvYXRkcHBvZ3Jhb3hwZ2lmaGJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5MDEwMzMsImV4cCI6MjA5MDQ3NzAzM30.2uanxlSn2zclvd5Be1yNzOymwKqvBXY0qkIigVMPCTQ';
const supabase = createClient(url, key);

async function testCatalogQueries() {
  console.log('--- 1. Testing fetchLiveStores query ---');
  const { data: stores, error: sErr } = await supabase
    .from('stores')
    .select('*')
    .eq('is_active', true)
    .eq('store_type', 'grocery')
    .order('rating', { ascending: false });

  if (sErr) {
    console.error('FAIL fetchLiveStores:', sErr);
  } else {
    console.log(`PASS fetchLiveStores: retrieved ${stores?.length} active grocery stores`);
  }

  console.log('\n--- 2. Testing fetchLiveItems for Bathu Maligai ---');
  const storeId = 'a4a93103-d328-4da9-8530-010c1e003136';
  const { data: items, error: iErr } = await supabase
    .from('catalog_items')
    .select('*, categories(id, name, name_ta), store:stores!inner(id, name, store_type, is_active)')
    .eq('is_available', true)
    .eq('store_id', storeId)
    .order('order_count', { ascending: false });

  if (iErr) {
    console.error('FAIL fetchLiveItems with joins:', iErr);
  } else {
    console.log(`PASS fetchLiveItems: retrieved ${items?.length} items for Bathu Maligai:`);
    items?.forEach(it => {
      console.log(`- Item: "${it.name}" (₹${it.price}), Category: "${it.categories?.name}", Store: "${it.store?.name}"`);
    });
  }

  console.log('\n--- 3. Testing fetchLiveItems for Smart Bazar ---');
  const smartBazarId = '1c32be27-9dde-4203-bd43-2272cb184397';
  const { data: sbItems, error: sbErr } = await supabase
    .from('catalog_items')
    .select('*, categories(id, name, name_ta), store:stores!inner(id, name, store_type, is_active)')
    .eq('is_available', true)
    .eq('store_id', smartBazarId);

  if (sbErr) {
    console.error('FAIL fetchLiveItems for Smart Bazar:', sbErr);
  } else {
    console.log(`PASS fetchLiveItems: retrieved ${sbItems?.length} items for Smart Bazar:`);
    sbItems?.forEach(it => {
      console.log(`- Item: "${it.name}" (₹${it.price}), Category: "${it.categories?.name}"`);
    });
  }
}

testCatalogQueries();
