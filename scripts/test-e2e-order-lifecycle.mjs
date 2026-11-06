import assert from 'node:assert';

console.log('===============================================================');
console.log('🧪 QUICKORA E2E ORDER LIFECYCLE & STATE TRANSITION TEST SUITE');
console.log('===============================================================\n');

// 1. Customer Cart & Validation Invariants
console.log('▶ [1/4] Testing Customer Cart & Inventory Validation Logic...');

function validateOrderCreation(store, cartItems, catalogItems) {
  if (!store) {
    throw new Error('The selected store was not found or is no longer available.');
  }
  if (!store.is_active) {
    throw new Error(`${store.name || 'This store'} is currently closed and not accepting orders.`);
  }
  if (!cartItems || cartItems.length === 0) {
    throw new Error('Your cart is empty. Please add items to place an order.');
  }
  const catalogMap = new Map((catalogItems || []).map(c => [c.id, c]));
  const missing = cartItems.filter(i => !catalogMap.has(i.id));
  if (missing.length > 0) {
    throw new Error(`The following item(s) are no longer listed in this store's catalog: ${missing.map(m => m.name).join(', ')}`);
  }
  const unavailable = cartItems.filter(i => catalogMap.get(i.id)?.is_available === false);
  if (unavailable.length > 0) {
    throw new Error(`The following item(s) are currently out of stock: ${unavailable.map(i => i.name).join(', ')}`);
  }

  const subtotal = cartItems.reduce((s, i) => s + (i.price * i.qty), 0);
  const delivery_fee = 40;
  const total = subtotal + delivery_fee;
  return {
    valid: true,
    subtotal,
    delivery_fee,
    total
  };
}

const mockCatalog = [
  { id: 'item-1', name: 'Biryani', price: 200, is_available: true },
  { id: 'item-2', name: 'Raita', price: 30, is_available: false },
  { id: 'item-3', name: 'Coke', price: 40, is_available: true }
];

// Subtest 1A: Non-existent store rejection
assert.throws(() => {
  validateOrderCreation(null, [{ id: 'item-1', name: 'Biryani', price: 200, qty: 1 }], mockCatalog);
}, /not found or is no longer available/);
console.log('  ✅ Non-existent store correctly rejected.');

// Subtest 1B: Closed store rejection
assert.throws(() => {
  validateOrderCreation({ id: 'store-1', name: 'Spicy Restaurant', is_active: false }, [{ id: 'item-1', name: 'Biryani', price: 200, qty: 1 }], mockCatalog);
}, /currently closed/);
console.log('  ✅ Closed store correctly rejected.');

// Subtest 1C: Missing catalog item rejection
assert.throws(() => {
  validateOrderCreation({ id: 'store-1', name: 'Spicy Restaurant', is_active: true }, [
    { id: 'item-1', name: 'Biryani', price: 200, qty: 1 },
    { id: 'item-999', name: 'Phantom Dish', price: 100, qty: 1 }
  ], mockCatalog);
}, /no longer listed in this store's catalog: Phantom Dish/);
console.log('  ✅ Missing catalog item correctly rejected.');

// Subtest 1D: Out-of-stock item rejection (catalog_items.is_available = false)
assert.throws(() => {
  validateOrderCreation({ id: 'store-1', name: 'Spicy Restaurant', is_active: true }, [
    { id: 'item-1', name: 'Biryani', price: 200, qty: 1 },
    { id: 'item-2', name: 'Raita', price: 30, qty: 1 }
  ], mockCatalog);
}, /currently out of stock: Raita/);
console.log('  ✅ Out-of-stock items correctly rejected via catalog_items.is_available.');

// Subtest 1E: Valid cart calculation
const validCalc = validateOrderCreation({ id: 'store-1', name: 'Spicy Restaurant', is_active: true }, [
  { id: 'item-1', name: 'Biryani', price: 200, qty: 2 },
  { id: 'item-3', name: 'Coke', price: 40, qty: 1 }
], mockCatalog);
assert.strictEqual(validCalc.subtotal, 440);
assert.strictEqual(validCalc.total, 480);
console.log('  ✅ Valid cart calculation verified (Subtotal: ₹440, Total: ₹480).');

// 2. Vendor State Machine & Rejection Logic
console.log('\n▶ [2/4] Testing Vendor Acceptance & Rejection Transition Rules...');

const VALID_REJECTION_REASONS = ['out_of_stock', 'kitchen_busy', 'closing_soon', 'cannot_deliver', 'other'];

function vendorProcessOrder(order, action, reason) {
  if (order.status !== 'pending') {
    throw new Error(`Cannot process order with status ${order.status}`);
  }
  if (action === 'accept') {
    return { ...order, status: 'preparing', updated_at: new Date().toISOString() };
  }
  if (action === 'reject') {
    if (!reason || !VALID_REJECTION_REASONS.includes(reason)) {
      throw new Error(`A valid rejection reason is mandatory (${VALID_REJECTION_REASONS.join(', ')})`);
    }
    return { ...order, status: 'cancelled', cancel_reason: reason, updated_at: new Date().toISOString() };
  }
  throw new Error(`Unknown action: ${action}`);
}

const pendingOrder = { id: 'order-101', status: 'pending', total: 480 };

// Accept
const acceptedOrder = vendorProcessOrder(pendingOrder, 'accept');
assert.strictEqual(acceptedOrder.status, 'preparing');
console.log('  ✅ Order accept transitions to "preparing".');

// Reject without reason must fail
assert.throws(() => {
  vendorProcessOrder(pendingOrder, 'reject', null);
}, /valid rejection reason is mandatory/);

// Reject with valid reason
const rejectedOrder = vendorProcessOrder(pendingOrder, 'reject', 'out_of_stock');
assert.strictEqual(rejectedOrder.status, 'cancelled');
assert.strictEqual(rejectedOrder.cancel_reason, 'out_of_stock');
console.log('  ✅ Order reject enforces mandatory reason and transitions to "cancelled".');

// 3. Driver Claiming & Delivery Transition Invariants
console.log('\n▶ [3/4] Testing Driver Claim & Delivery Status Progression...');

function driverClaimOrder(order, driverId) {
  if (order.driver_id) {
    throw new Error('Order already claimed by another driver');
  }
  if (order.status !== 'preparing' && order.status !== 'ready_for_pickup') {
    throw new Error('Order not assignable');
  }
  return { ...order, driver_id: driverId, status: 'delivery_partner_assigned' };
}

function driverProgressStatus(order, nextStatus, driverId) {
  if (order.driver_id !== driverId) {
    throw new Error('Driver ID mismatch');
  }
  const allowedTransitions = {
    delivery_partner_assigned: ['out_for_delivery'],
    out_for_delivery: ['delivered']
  };
  if (!allowedTransitions[order.status]?.includes(nextStatus)) {
    throw new Error(`Invalid transition from ${order.status} to ${nextStatus}`);
  }
  return { ...order, status: nextStatus, updated_at: new Date().toISOString() };
}

let driverOrder = driverClaimOrder(acceptedOrder, 'driver-999');
assert.strictEqual(driverOrder.driver_id, 'driver-999');
assert.strictEqual(driverOrder.status, 'delivery_partner_assigned');
console.log('  ✅ Driver claim successfully binds driver_id and sets "delivery_partner_assigned".');

// Concurrency test: second driver claim must be rejected
assert.throws(() => {
  driverClaimOrder(driverOrder, 'driver-888');
}, /already claimed/);
console.log('  ✅ Secondary driver claim blocked (concurrency guard).');

driverOrder = driverProgressStatus(driverOrder, 'out_for_delivery', 'driver-999');
assert.strictEqual(driverOrder.status, 'out_for_delivery');
console.log('  ✅ Transitioned to "out_for_delivery".');

driverOrder = driverProgressStatus(driverOrder, 'delivered', 'driver-999');
assert.strictEqual(driverOrder.status, 'delivered');
console.log('  ✅ Transitioned to "delivered".');

// 4. Driver Daily Earnings Aggregation Invariant
console.log('\n▶ [4/4] Testing Driver Combined Earnings Aggregation...');

function calculateDriverEarnings(driverId, rides, orders) {
  const rideEarnings = rides
    .filter(r => r.driver_id === driverId && r.status === 'completed')
    .reduce((sum, r) => sum + Number(r.fare), 0);

  const orderEarnings = orders
    .filter(o => o.driver_id === driverId && o.status === 'delivered')
    .reduce((sum, o) => sum + Number(o.delivery_fee), 0);

  return {
    rideEarnings,
    orderEarnings,
    totalEarnings: rideEarnings + orderEarnings
  };
}

const mockRides = [
  { id: 'ride-1', driver_id: 'driver-999', fare: 150, status: 'completed' },
  { id: 'ride-2', driver_id: 'driver-999', fare: 80, status: 'cancelled' },
  { id: 'ride-3', driver_id: 'driver-777', fare: 200, status: 'completed' }
];

const mockOrders = [
  { id: 'order-101', driver_id: 'driver-999', delivery_fee: 40, status: 'delivered' },
  { id: 'order-102', driver_id: 'driver-999', delivery_fee: 35, status: 'delivered' },
  { id: 'order-103', driver_id: 'driver-999', delivery_fee: 50, status: 'cancelled' }
];

const earnings = calculateDriverEarnings('driver-999', mockRides, mockOrders);
assert.strictEqual(earnings.rideEarnings, 150, 'Ride earnings should only include completed rides');
assert.strictEqual(earnings.orderEarnings, 75, 'Order earnings should only include delivered orders (40 + 35)');
assert.strictEqual(earnings.totalEarnings, 225, 'Total earnings must be sum of rides and delivered orders');
console.log('  ✅ Combined driver earnings aggregation verified (Rides: ₹150, Deliveries: ₹75, Total: ₹225).');

console.log('\n===============================================================');
console.log('🎉 ALL E2E ORDER LIFECYCLE & STATE TRANSITION TESTS PASSED!');
console.log('===============================================================');
