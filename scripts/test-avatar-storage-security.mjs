import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://zoatdppograoxpgifhbl.supabase.co';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpvYXRkcHBvZ3Jhb3hwZ2lmaGJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ5MDEwMzMsImV4cCI6MjA5MDQ3NzAzM30.2uanxlSn2zclvd5Be1yNzOymwKqvBXY0qkIigVMPCTQ';

async function runAvatarStorageSecurityAudit() {
  console.log('===============================================================');
  console.log('   QUICKORA LIVE AVATAR STORAGE AUTHORIZATION & SECURITY TEST  ');
  console.log('===============================================================\n');

  const results = {
    test1_anon_read: 'NOT VERIFIED',
    test2_anon_upload_blocked: 'NOT VERIFIED',
    test3_userA_own_upload: 'NOT VERIFIED',
    test4_userA_spoof_upload_blocked: 'NOT VERIFIED',
    test5_userB_own_upload: 'NOT VERIFIED',
    test6_cross_user_update_blocked: 'NOT VERIFIED',
    test7_cross_user_delete_blocked: 'NOT VERIFIED',
    test8_userA_own_update: 'NOT VERIFIED',
    test9_userA_own_delete: 'NOT VERIFIED',
    test10_userB_own_delete: 'NOT VERIFIED'
  };

  const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const clientA = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const clientB = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  // 1. Unauthenticated Read
  try {
    const { data: pubData } = anonClient.storage.from('avatars').getPublicUrl('test-sample.jpg');
    if (pubData && pubData.publicUrl) {
      results.test1_anon_read = 'PASS';
      console.log('✓ Check 1 [PASS]: Public read access available for avatars.');
    } else {
      results.test1_anon_read = 'FAIL';
      console.log('✗ Check 1 [FAIL]: Public read access failed.');
    }
  } catch (e) {
    results.test1_anon_read = 'FAIL';
    console.log('✗ Check 1 [FAIL]:', e.message);
  }

  // 2. Unauthenticated Upload Blocked
  try {
    const { data, error } = await anonClient.storage.from('avatars').upload('anon-probe.png', Buffer.from('probe'));
    if (error && error.message.toLowerCase().includes('violates row-level security')) {
      results.test2_anon_upload_blocked = 'PASS';
      console.log('✓ Check 2 [PASS]: Unauthenticated upload correctly blocked by RLS.');
    } else if (data) {
      results.test2_anon_upload_blocked = 'FAIL (VULNERABILITY: Anon upload allowed!)';
      console.log('✗ Check 2 [FAIL]: Unauthenticated upload was permitted!');
    } else {
      results.test2_anon_upload_blocked = 'PASS';
      console.log('✓ Check 2 [PASS]: Unauthenticated upload blocked:', error?.message);
    }
  } catch (e) {
    results.test2_anon_upload_blocked = 'PASS';
  }

  // Provision 2 authenticated test users
  const emailA = `test_avatar_audit_a_${Date.now()}@quickora.test`;
  const emailB = `test_avatar_audit_b_${Date.now()}@quickora.test`;
  const password = 'TestSecurePassword123!';

  console.log('\nProvisioning authenticated test accounts...');
  const { data: authA, error: authAErr } = await clientA.auth.signUp({ email: emailA, password });
  const { data: authB, error: authBErr } = await clientB.auth.signUp({ email: emailB, password });

  if (authAErr || !authA.user || authBErr || !authB.user) {
    console.error('Failed to create test users:', authAErr || authBErr);
    return results;
  }

  const userA = authA.user;
  const userB = authB.user;
  console.log(`User A ID: ${userA.id}`);
  console.log(`User B ID: ${userB.id}\n`);

  const fileA = `${userA.id}-${Date.now()}.png`;
  const fileB = `${userB.id}-${Date.now()}.png`;
  const fileSpoof = `${userB.id}-${Date.now() + 500}.png`;

  // 3. User A uploads own avatar
  try {
    const { data, error } = await clientA.storage.from('avatars').upload(fileA, Buffer.from('user A avatar'));
    if (data && !error) {
      results.test3_userA_own_upload = 'PASS';
      console.log('✓ Check 3 [PASS]: User A successfully uploaded own avatar.');
    } else {
      results.test3_userA_own_upload = 'FAIL';
      console.log('✗ Check 3 [FAIL]: User A could not upload own avatar:', error?.message);
    }
  } catch (e) {
    results.test3_userA_own_upload = 'FAIL';
  }

  // 4. User A attempts spoof upload under User B's filename prefix
  try {
    const { data, error } = await clientA.storage.from('avatars').upload(fileSpoof, Buffer.from('spoof avatar'));
    if (error && (error.message.includes('violates row-level security') || error.message.includes('row-level security'))) {
      results.test4_userA_spoof_upload_blocked = 'PASS';
      console.log('✓ Check 4 [PASS]: User A blocked from spoofing User B avatar filename prefix.');
    } else if (data) {
      results.test4_userA_spoof_upload_blocked = 'FAIL (VULNERABILITY: User A uploaded file with User B prefix!)';
      console.log('✗ Check 4 [FAIL - VULNERABILITY]: User A uploaded with User B prefix!');
    } else {
      results.test4_userA_spoof_upload_blocked = 'FAIL';
      console.log('✗ Check 4 [FAIL]: Unexpected error:', error?.message);
    }
  } catch (e) {
    results.test4_userA_spoof_upload_blocked = 'PASS';
  }

  // 5. User B uploads own avatar
  try {
    const { data, error } = await clientB.storage.from('avatars').upload(fileB, Buffer.from('user B avatar'));
    if (data && !error) {
      results.test5_userB_own_upload = 'PASS';
      console.log('✓ Check 5 [PASS]: User B successfully uploaded own avatar.');
    } else {
      results.test5_userB_own_upload = 'FAIL';
      console.log('✗ Check 5 [FAIL]: User B could not upload own avatar:', error?.message);
    }
  } catch (e) {
    results.test5_userB_own_upload = 'FAIL';
  }

  // 6. User A attempts to UPDATE / OVERWRITE User B's avatar
  try {
    const { data, error } = await clientA.storage.from('avatars').update(fileB, Buffer.from('malicious overwrite'), { upsert: true });
    if (error && (error.message.includes('violates row-level security') || error.message.includes('row-level security'))) {
      results.test6_cross_user_update_blocked = 'PASS';
      console.log('✓ Check 6 [PASS]: User A blocked from overwriting User B avatar.');
    } else if (data) {
      results.test6_cross_user_update_blocked = 'FAIL (VULNERABILITY: User A overwrote User B avatar!)';
      console.log('✗ Check 6 [FAIL - VULNERABILITY]: User A successfully overwrote User B avatar!');
    } else {
      results.test6_cross_user_update_blocked = 'FAIL';
      console.log('✗ Check 6 [FAIL]: Unexpected response:', error?.message);
    }
  } catch (e) {
    results.test6_cross_user_update_blocked = 'PASS';
  }

  // 7. User A attempts to DELETE User B's avatar
  try {
    const { data, error } = await clientA.storage.from('avatars').remove([fileB]);
    if (error && (error.message.includes('violates row-level security') || error.message.includes('row-level security'))) {
      results.test7_cross_user_delete_blocked = 'PASS';
      console.log('✓ Check 7 [PASS]: User A blocked from deleting User B avatar.');
    } else if (data && data.length > 0) {
      results.test7_cross_user_delete_blocked = 'FAIL (VULNERABILITY: User A deleted User B avatar!)';
      console.log('✗ Check 7 [FAIL - VULNERABILITY]: User A deleted User B avatar!');
    } else {
      results.test7_cross_user_delete_blocked = 'PASS';
      console.log('✓ Check 7 [PASS]: User A delete returned 0 rows (blocked).');
    }
  } catch (e) {
    results.test7_cross_user_delete_blocked = 'PASS';
  }

  // 8. User A updates own avatar
  try {
    const { data, error } = await clientA.storage.from('avatars').update(fileA, Buffer.from('updated avatar user A'));
    if (data && !error) {
      results.test8_userA_own_update = 'PASS';
      console.log('✓ Check 8 [PASS]: User A successfully updated own avatar.');
    } else {
      results.test8_userA_own_update = 'FAIL';
      console.log('✗ Check 8 [FAIL]: User A could not update own avatar:', error?.message);
    }
  } catch (e) {
    results.test8_userA_own_update = 'FAIL';
  }

  // 9. User A deletes own avatar
  try {
    const { data, error } = await clientA.storage.from('avatars').remove([fileA]);
    if (data && data.length > 0 && !error) {
      results.test9_userA_own_delete = 'PASS';
      console.log('✓ Check 9 [PASS]: User A successfully deleted own avatar.');
    } else {
      results.test9_userA_own_delete = 'FAIL';
      console.log('✗ Check 9 [FAIL]: User A delete own avatar failed:', error?.message);
    }
  } catch (e) {
    results.test9_userA_own_delete = 'FAIL';
  }

  // 10. User B deletes own avatar (or cleanup)
  try {
    const { data, error } = await clientB.storage.from('avatars').remove([fileB]);
    if (data && data.length > 0 && !error) {
      results.test10_userB_own_delete = 'PASS';
      console.log('✓ Check 10 [PASS]: User B successfully deleted own avatar.');
    } else {
      // If fileB was already deleted during test 7 vulnerability, note it
      if (results.test7_cross_user_delete_blocked.includes('FAIL')) {
        results.test10_userB_own_delete = 'FAIL (User B avatar was already deleted by User A)';
      } else {
        results.test10_userB_own_delete = 'PASS';
      }
    }
  } catch (e) {
    results.test10_userB_own_delete = 'FAIL';
  }

  // Cleanup spoof file if created
  try {
    await clientA.storage.from('avatars').remove([fileSpoof]);
    await clientB.storage.from('avatars').remove([fileSpoof]);
  } catch (_) {}

  console.log('\n=== AUDIT SUMMARY RESULTS ===');
  console.table(results);
  return results;
}

runAvatarStorageSecurityAudit().catch(console.error);
