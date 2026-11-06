/**
 * Quickora Service Zone
 * Centre: Punjai Puliyampatty, Tamil Nadu, India (11.3528, 77.1686)
 * Radius: 10 km
 *
 * Source of truth: Quickora Android utils/serviceZone.ts
 */

export const ZONE_CENTER = { lat: 11.3528, lng: 77.1686 } as const;
export const ZONE_RADIUS_KM = 10;

/** Haversine great-circle distance in km */
export function distanceKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Returns true when the given point is inside the Quickora service zone (10 km radius) */
export function isInsideServiceZone(lat: number, lng: number): boolean {
  return distanceKm(lat, lng, ZONE_CENTER.lat, ZONE_CENTER.lng) <= ZONE_RADIUS_KM;
}

/** Supported vehicle types eligible for long-distance drop beyond the 10 km zone */
export const LONG_DISTANCE_DROP_VEHICLES = [
  'taxi_car',
  'taxi_auto',
  'log_truck',
  'log_mini_auto',
] as const;

/** Bike vehicle types subject to the strict 10 km pickup AND 10 km drop restriction */
export const BIKE_VEHICLES = ['taxi_bike', 'log_bike', 'bike', 'bike_taxi', 'parcel'] as const;

export function isBikeVehicle(vehicleId?: string | null): boolean {
  if (!vehicleId) return false;
  const cleanId = vehicleId.trim().toLowerCase();
  return (BIKE_VEHICLES as readonly string[]).includes(cleanId);
}

/**
 * Returns true if the selected transport vehicle type is permitted to have a
 * Drop location beyond the 10 km service zone.
 * 
 * BUSINESS RULE (CUSTOMER-P1-TRANSPORT-RADIUS-001):
 * - BIKE (taxi_bike, log_bike): Pickup <= 10 KM AND Drop <= 10 KM (returns false)
 * - OTHER VEHICLES (Auto, Car, Tata Ace, Truck): Drop may exceed 10 KM (returns true)
 */
export function isLongDistanceDropAllowed(vehicleId?: string | null): boolean {
  if (!vehicleId) return false;
  return !isBikeVehicle(vehicleId);
}

/** Distance from the zone centre (rounded, for display) */
export function distanceFromZoneCenter(lat: number, lng: number): number {
  return parseFloat(distanceKm(lat, lng, ZONE_CENTER.lat, ZONE_CENTER.lng).toFixed(1));
}
