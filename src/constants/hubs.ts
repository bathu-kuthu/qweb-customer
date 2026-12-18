/**
 * Canonical centralized Grocery Store & geographic coordinates used across
 * customer cart, road distance calculation, checkout, and order tracking.
 */
export const GROCERY_STORE_ID = '11111111-1111-4111-8111-111111111111' as const;

export const GROCERY_DEFAULT_LOCATION = {
  id: GROCERY_STORE_ID,
  name: 'Grocery Store',
  label: 'Grocery Store',
  lat: 11.352445,
  lng: 77.166650,
  mobileNo: '9715749855',
  minOrder: 100,
} as const;

export const SERVICE_ZONE_CENTER = {
  lat: GROCERY_DEFAULT_LOCATION.lat,
  lng: GROCERY_DEFAULT_LOCATION.lng,
} as const;
