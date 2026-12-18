export interface User {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  avatar_url?: string | null;
  avatar?: string | null;
  is_driver?: boolean;
  total_rides?: number;
  total_spent?: number;
  rating?: number;
  preferred_language?: string;
}

export type { FoodAddress, CreateAddressInput } from '../services/addressService';

export type DomainType = 'home' | 'transport' | 'food' | 'grocery' | 'orders' | 'wishlist';

export interface Vehicle {
  id: 'taxi_bike' | 'taxi_auto' | 'taxi_car' | 'log_mini_auto' | 'log_truck';
  name: string;
  nameTa: string;
  category: 'taxi' | 'logistics';
  capacity: string;
  etaMins: number;
  baseFee: number;
  includedKm: number;
  perKmRate: number;
  icon: string;
  image?: string;
  badge?: string;
  description: string;
  descriptionTa: string;
}

export type PoiType = 'town' | 'village' | 'village_location' | 'landmark' | 'street';

export interface Poi {
  id?: number | string;
  name: string;
  nameTa: string;
  lat: number;
  lng: number;
  poiType?: PoiType;
  zoomTier?: 1 | 2 | 3;
  parentLocality?: string;
  searchAliases?: string[];
}

export interface TransportFeeConfig {
  id: string;
  vehicle_type: string;
  base_fee: number;
  included_km: number;
  fee_per_km: number;
  minimum_fare: number;
  long_pickup_charge_per_km?: number;
  waiting_charge_per_minute?: number;
  cancellation_fee?: number;
  gst_percentage?: number;
  commission_percentage?: number;
  surge_type?: string | null;
  surge_amount?: number;
  is_surge_active?: boolean;
  surge_deduction?: boolean;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface FareBreakdown {
  base: number;
  extra: number;
  rate: number;
  included_km: number;
  extra_km_charge: number;
  long_pickup_charge: number;
  surge_charges: number;
  surge_type?: string | null;
  surge_amount?: number;
  is_surge_active?: boolean;
  surge_deduction?: boolean;
  customer_surge_fee?: number;
  partner_surge_bonus?: number;
  commission_percentage?: number;
  commission_amount?: number;
  subtotal: number;
  gst_percentage: number;
  gst_amount: number;
  cancellation_fee: number;
}

export interface FareState {
  total: number;
  dist: number;
  dur: number;
  coords?: [number, number][];
  roadDistanceKm?: number;
  pickupAccessKm?: number;
  dropAccessKm?: number;
  snappedPickup?: [number, number];
  snappedDrop?: [number, number];
  breakdown: FareBreakdown;
}

export interface LocationPoint {
  address: string;
  name?: string;
  nameTa?: string;
  latitude: number;
  longitude: number;
}

export interface Ride {
  id: string;
  user_id: string;
  service_type: string;
  pickup_location: LocationPoint;
  drop_location: LocationPoint;
  pickup_address: string;
  drop_address: string;
  distance_km: number;
  fare: number;
  base_fare?: number;
  distance_fare?: number;
  status: 'pending' | 'accepted' | 'picked_up' | 'on_ride' | 'completed' | 'cancelled';
  otp_code?: string;
  driver_id?: string | null;
  sender_phone?: string | null;
  receiver_phone?: string | null;
  details?: string | null;
  cancel_reason?: string | null;
  is_reviewed?: boolean;
  created_at: string;
  updated_at?: string;
  driver_name?: string;
  driver_phone?: string;
  driver_avatar?: string | null;
  driver_vehicle_type?: string | null;
  driver_vehicle_number?: string | null;
  driver_rating?: number;
}

export interface Store {
  id: string;
  name: string;
  nameTa?: string;
  category: 'food' | 'grocery' | 'retail';
  rating: number;
  ratingCount?: number;
  deliveryTimeMins: number;
  distanceKm?: number;
  minOrder?: number;
  cuisine: string;
  cuisineTa?: string;
  description?: string;
  imageUrl: string;
  bannerUrl?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  is_active?: boolean;
  isActive?: boolean;
  featured?: boolean;
  offers?: string[];
  isPureVeg?: boolean;
  deliveryFee?: number;
  deliveryTime?: string;
  dishCount?: number;
  dishNames?: string[];
  categoryTags?: string[];
  verificationStatus?: string;
}

export interface CatalogCategory {
  id: string;
  name: string;
  name_ta?: string | null;
  nameTa?: string | null;
  icon?: string | null;
  image_url?: string | null;
  store_type: 'food' | 'grocery' | 'retail';
  sort_order: number;
  is_active?: boolean;
}

export interface CatalogItem {
  id: string;
  storeId: string;
  storeName?: string;
  name: string;
  nameTa?: string;
  description: string;
  descriptionTa?: string;
  price: number;
  originalPrice?: number;
  discountPercentage?: number;
  category: string;
  categoryIcon?: string | null;
  isVeg: boolean;
  imageUrl: string;
  unit?: string;
  rating?: number;
  orderCount?: number;
  ingredients?: string[];
  isAvailable?: boolean;
}

export interface Coupon {
  id: string;
  code: string;
  store_id?: string | null;
  domain?: string;
  discount_type: 'percentage' | 'fixed';
  discount_value: number;
  min_order_amount: number;
  max_discount_amount?: number | null;
  start_date?: string;
  end_date?: string;
  weekly_limit_per_user?: number;
  monthly_limit_per_user?: number;
  is_active: boolean;
  source?: 'coupons' | 'offers' | 'promotions' | 'fallback';
}

export interface AppliedCoupon {
  id: string;
  code: string;
  discount: number;
  discount_type?: 'percentage' | 'fixed';
  discount_value?: number;
  max_discount_amount?: number | null;
  min_order_amount?: number;
  store_id?: string | null;
  source?: 'coupons' | 'offers' | 'promotions' | 'fallback';
}

export interface DeliveryFeeConfig {
  id: string;
  service_type: 'food' | 'grocery' | 'shops';
  base_fee: number;
  included_km: number;
  fee_per_km: number;
  minimum_fee: number;
  maximum_fee?: number | null;
  gst_percentage: number;
  commission_percentage?: number;
  surge_type?: string | null;
  surge_amount?: number;
  is_surge_active?: boolean;
  surge_deduction?: boolean;
  is_active: boolean;
  source_table?: 'fee_config' | 'delivery_fee_config' | 'transport_fee_config';
  multi_store_enabled?: boolean;
  extra_stop_fee?: number;
  extra_stop_included_km?: number;
  extra_stop_per_km?: number;
  max_stores_per_order?: number;
  max_inter_store_km?: number;
  min_extra_store_subtotal?: number;
}

export interface DeliveryLocation {
  lat: number;
  lng: number;
  address: string;
  label?: string;
  addressId?: string;
  recipientName?: string;
  primaryPhone?: string;
  secondaryPhone?: string;
  doorFlat?: string;
  street?: string;
  landmark?: string;
}

export interface CartStoreInfo {
  id: string;
  name: string;
  domain: 'food' | 'grocery';
  minOrder?: number;
  latitude?: number;
  longitude?: number;
  address?: string;
}

export interface CartItem {
  item: CatalogItem;
  quantity: number;
  storeName: string;
  domain: 'food' | 'grocery';
}

export type OrderStatus =
  | 'pending'
  | 'confirmed'
  | 'preparing'
  | 'delivery_partner_assigned'
  | 'ready_for_pickup'
  | 'picked_up'
  | 'out_for_delivery'
  | 'on_way'
  | 'delivered'
  | 'cancelled';

export interface OrderReviewInput {
  order_id: string;
  user_id: string;
  store_id: string;
  driver_id?: string | null;
  food_rating: number;
  restaurant_rating: number;
  driver_rating?: number | null;
  feedback?: string | null;
}

export interface Order {
  id: string;
  batch_id?: string | null;
  pickup_sequence_order?: number;
  is_batch_primary?: boolean;
  batch_stops?: Array<{
    seq: number;
    store_id: string;
    store_name: string;
    store_type?: 'food' | 'grocery' | 'retail';
    subtotal: number;
    order_id?: string;
  }>;
  user_id: string;
  store_id?: string;
  store_name?: string;
  store_type?: 'food' | 'grocery' | 'retail';
  domain?: 'food' | 'grocery' | 'retail';
  items: Array<{
    id: string;
    name: string;
    quantity: number;
    price: number;
    isVeg?: boolean;
    image_url?: string;
    original_price?: number;
    qty?: number;
  }>;
  subtotal: number;
  delivery_fee: number;
  gst?: number;
  surge_type?: string | null;
  surge_amount?: number;
  surge_deducted?: boolean;
  partner_surge_bonus?: number;
  commission_percentage?: number;
  commission_amount?: number;
  platform_fee?: number;
  offer_discount?: number;
  discount?: number;
  total: number;
  status: OrderStatus;
  delivery_address: string;
  delivery_lat?: number | null;
  delivery_lng?: number | null;
  store_lat?: number | null;
  store_lng?: number | null;
  customer_name?: string | null;
  customer_phone: string;
  delivery_notes?: string | null;
  notes?: string | null;
  cancel_reason?: string | null;
  is_reviewed?: boolean;
  payment_method: 'cod' | 'cashfree' | 'upi';
  payment_status?: 'pending' | 'paid' | 'failed' | 'refunded';
  payment_ref?: string;
  cashfree_order_id?: string | null;
  cashfree_payment_id?: string | null;
  cashfree_signature?: string | null;
  applied_offer_id?: string | null;
  created_at: string;
  driver_id?: string | null;
  driver_name?: string;
  driver_phone?: string;
  driver_vehicle?: string;
  driver_rating?: number;
  eta_mins?: number;
  pending_at?: string;
  confirmed_at?: string;
  preparing_at?: string;
  out_for_delivery_at?: string;
  delivered_at?: string;
  cancelled_at?: string;
}

export interface SavedAddress {
  id: string;
  label: 'Home' | 'Work' | 'Other';
  address: string;
  landmark?: string;
  lat?: number;
  lng?: number;
  is_default?: boolean;
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  type: 'order' | 'promo' | 'system';
  created_at: string;
  read: boolean;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'support' | 'bot';
  text: string;
  timestamp: string;
}
