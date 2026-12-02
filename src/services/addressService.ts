import { supabase } from '../config/supabase';

export interface FoodAddress {
  id: string;
  user_id: string;
  name: string;
  phone: string;
  secondary_phone?: string | null;
  door_flat: string;
  street: string;
  landmark?: string | null;
  city: string;
  state?: string | null;
  pincode?: string | null;
  lat: number;
  lng: number;
  is_default: boolean;
  label?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAddressInput {
  name: string;
  phone: string;
  secondary_phone?: string;
  door_flat: string;
  street: string;
  landmark?: string;
  city: string;
  lat: number;
  lng: number;
  is_default?: boolean;
  label?: string;
}

const SECONDARY_PHONE_STORAGE_KEY = 'quickora_addr_secondary_phones_v1';

function readSecondaryPhoneMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(SECONDARY_PHONE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveSecondaryPhoneForAddress(addressId: string, secondaryPhone?: string | null) {
  if (!addressId) return;
  try {
    const map = readSecondaryPhoneMap();
    const clean = (secondaryPhone || '').replace(/\D/g, '').slice(-10);
    if (clean.length === 10) {
      map[addressId] = clean;
      localStorage.setItem('quickora_web_secondary_phone', clean);
    } else {
      delete map[addressId];
    }
    localStorage.setItem(SECONDARY_PHONE_STORAGE_KEY, JSON.stringify(map));
  } catch { }
}

function extractEmbeddedSecondaryPhone(landmark?: string | null): {
  cleanLandmark: string | null;
  secondaryPhone: string | null;
} {
  if (!landmark) return { cleanLandmark: null, secondaryPhone: null };
  const match = landmark.match(/\s*\[Alt:\s*(\d{10})\]\s*$/i);
  if (match) {
    const cleanLandmark = landmark.replace(/\s*\[Alt:\s*\d{10}\]\s*$/i, '').trim() || null;
    return { cleanLandmark, secondaryPhone: match[1] };
  }
  return { cleanLandmark: landmark, secondaryPhone: null };
}

function enrichAddressWithSecondaryPhone(addr: FoodAddress): FoodAddress {
  const map = readSecondaryPhoneMap();
  const { cleanLandmark, secondaryPhone: embeddedAlt } = extractEmbeddedSecondaryPhone(addr.landmark);
  const resolvedSecondary = addr.secondary_phone || embeddedAlt || map[addr.id] || null;
  if (resolvedSecondary && addr.id && !map[addr.id]) {
    saveSecondaryPhoneForAddress(addr.id, resolvedSecondary);
  }
  return {
    ...addr,
    landmark: cleanLandmark,
    secondary_phone: resolvedSecondary,
  };
}

const SELECT_COLS =
  'id, user_id, name:full_name, phone, door_flat:door_no, street, landmark, city, state, pincode, lat:latitude, lng:longitude, is_default, label, created_at, updated_at';

const getCacheKey = (userId: string) => `quickora_food_addresses_${userId}`;
let _cachedAddresses: FoodAddress[] | null = null;
let _cachedUserId: string | null = null;

export const AddressService = {
  clearCache(userId?: string) {
    _cachedAddresses = null;
    _cachedUserId = null;
    if (userId) {
      try {
        localStorage.removeItem(getCacheKey(userId));
      } catch { }
    }
    try {
      localStorage.removeItem('quickora_food_addresses_cache');
    } catch { }
  },

  async list(forceRefresh = false): Promise<FoodAddress[]> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;

    // Strict security: Never return cached or fresh addresses to unauthenticated users
    if (!user) {
      this.clearCache();
      return [];
    }

    // Reset in-memory cache if user changed
    if (_cachedUserId && _cachedUserId !== user.id) {
      _cachedAddresses = null;
      _cachedUserId = null;
    }

    if (!forceRefresh && _cachedAddresses && _cachedAddresses.length > 0 && _cachedUserId === user.id) {
      return _cachedAddresses;
    }

    // Try reading user-scoped disk fallback on cold start
    if (!_cachedAddresses) {
      try {
        const stored = localStorage.getItem(getCacheKey(user.id));
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            _cachedAddresses = parsed;
            _cachedUserId = user.id;
            if (!forceRefresh) {
              this.list(true).catch(() => { });
              return _cachedAddresses;
            }
          }
        }
      } catch { }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch { }
    }, 8000);

    try {
      const { data, error } = await supabase
        .from('food_addresses')
        .select(SELECT_COLS)
        .eq('user_id', user.id)
        .order('is_default', { ascending: false })
        .order('created_at', { ascending: false })
        .abortSignal(controller.signal);

      clearTimeout(timer);
      if (error) {
        console.warn('[AddressService] list error:', error.message);
        return _cachedAddresses ?? [];
      }

      const list = ((data ?? []) as FoodAddress[]).map(enrichAddressWithSecondaryPhone);
      _cachedAddresses = list;
      _cachedUserId = user.id;
      try {
        localStorage.setItem(getCacheKey(user.id), JSON.stringify(list));
      } catch { }
      return list;
    } catch {
      clearTimeout(timer);
      return _cachedAddresses ?? [];
    }
  },

  async create(input: CreateAddressInput): Promise<FoodAddress> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) throw new Error('Not authenticated');

    // Robust input validation
    const name = input.name?.trim() || '';
    if (!name || name.length > 100) {
      throw new Error('Please enter a valid full name (1-100 characters).');
    }

    const cleanPhone = input.phone?.replace(/\D/g, '') || '';
    if (cleanPhone.length !== 10) {
      throw new Error('Please enter a valid 10-digit mobile number.');
    }

    const door = input.door_flat?.trim() || '';
    if (!door || door.length > 100) {
      throw new Error('Please enter flat/door/floor details (1-100 characters).');
    }

    const street = input.street?.trim() || '';
    if (!street || street.length > 200) {
      throw new Error('Please enter street/area details (1-200 characters).');
    }

    const city = input.city?.trim() || '';
    if (!city || city.length > 100) {
      throw new Error('Please enter city name (1-100 characters).');
    }

    if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) {
      throw new Error('Invalid latitude coordinates.');
    }

    if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) {
      throw new Error('Invalid longitude coordinates.');
    }

    const cleanSecondary = input.secondary_phone?.replace(/\D/g, '').slice(-10) || '';
    if (input.secondary_phone && input.secondary_phone.trim() && cleanSecondary.length !== 10) {
      throw new Error('Please enter a valid 10-digit secondary mobile number.');
    }

    const baseLandmark = input.landmark?.trim() ? input.landmark.trim().slice(0, 130) : '';
    const landmarkWithSecondary =
      cleanSecondary.length === 10
        ? `${baseLandmark ? baseLandmark + ' ' : ''}[Alt: ${cleanSecondary}]`
        : baseLandmark || null;

    const validLabels = ['home', 'work', 'other'];
    let safeLabel = input.label?.trim().toLowerCase() || 'home';
    if (!validLabels.includes(safeLabel)) {
      safeLabel = 'other';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch { }
    }, 6000);

    try {
      if (input.is_default) {
        await supabase
          .from('food_addresses')
          .update({ is_default: false })
          .eq('user_id', user.id)
          .abortSignal(controller.signal);
      }

      const { data, error } = await supabase
        .from('food_addresses')
        .insert({
          user_id: user.id,
          full_name: name,
          phone: cleanPhone,
          door_no: door,
          street: street,
          landmark: landmarkWithSecondary,
          city: city,
          latitude: input.lat,
          longitude: input.lng,
          is_default: input.is_default ?? false,
          label: safeLabel,
        })
        .select(SELECT_COLS)
        .abortSignal(controller.signal)
        .single();

      clearTimeout(timer);
      if (error) {
        if (import.meta.env.DEV) console.warn('[AddressService] create error:', error.message);
        throw new Error('Failed to save address. Please try again.');
      }
      const created = enrichAddressWithSecondaryPhone(data as FoodAddress);
      if (cleanSecondary.length === 10) {
        saveSecondaryPhoneForAddress(created.id, cleanSecondary);
        created.secondary_phone = cleanSecondary;
      }
      this.clearCache(user.id);
      return created;
    } catch (err: any) {
      clearTimeout(timer);
      if (import.meta.env.DEV) console.warn('[AddressService] create exception:', err?.message);
      throw new Error('Failed to save address. Please try again.');
    }
  },

  async update(id: string, input: Partial<CreateAddressInput>): Promise<FoodAddress> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) throw new Error('Not authenticated');

    const updatePayload: any = {};

    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 100) {
        throw new Error('Please enter a valid full name (1-100 characters).');
      }
      updatePayload.full_name = name;
    }

    if (input.phone !== undefined) {
      const cleanPhone = input.phone.replace(/\D/g, '');
      if (cleanPhone.length !== 10) {
        throw new Error('Please enter a valid 10-digit mobile number.');
      }
      updatePayload.phone = cleanPhone;
    }

    if (input.door_flat !== undefined) {
      const door = input.door_flat.trim();
      if (!door || door.length > 100) {
        throw new Error('Please enter flat/door/floor details (1-100 characters).');
      }
      updatePayload.door_no = door;
    }

    if (input.street !== undefined) {
      const street = input.street.trim();
      if (!street || street.length > 200) {
        throw new Error('Please enter street/area details (1-200 characters).');
      }
      updatePayload.street = street;
    }

    if (input.city !== undefined) {
      const city = input.city.trim();
      if (!city || city.length > 100) {
        throw new Error('Please enter city name (1-100 characters).');
      }
      updatePayload.city = city;
    }

    const cleanSecondary =
      input.secondary_phone !== undefined
        ? input.secondary_phone.replace(/\D/g, '').slice(-10)
        : undefined;
    if (
      input.secondary_phone !== undefined &&
      input.secondary_phone.trim() &&
      cleanSecondary?.length !== 10
    ) {
      throw new Error('Please enter a valid 10-digit secondary mobile number.');
    }

    if (input.landmark !== undefined || cleanSecondary !== undefined) {
      const baseLandmark = input.landmark?.trim() ? input.landmark.trim().slice(0, 130) : '';
      const existingAlt = readSecondaryPhoneMap()[id] || '';
      const effectiveAlt = cleanSecondary !== undefined ? cleanSecondary : existingAlt;
      if (input.landmark !== undefined) {
        updatePayload.landmark =
          effectiveAlt.length === 10
            ? `${baseLandmark ? baseLandmark + ' ' : ''}[Alt: ${effectiveAlt}]`
            : baseLandmark || null;
      }
    }

    if (input.lat !== undefined) {
      if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) {
        throw new Error('Invalid latitude coordinates.');
      }
      updatePayload.latitude = input.lat;
    }

    if (input.lng !== undefined) {
      if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) {
        throw new Error('Invalid longitude coordinates.');
      }
      updatePayload.longitude = input.lng;
    }

    if (input.is_default !== undefined) {
      updatePayload.is_default = input.is_default;
    }

    if (input.label !== undefined) {
      let safeLabel = input.label?.trim().toLowerCase() || 'home';
      if (!['home', 'work', 'other'].includes(safeLabel)) {
        safeLabel = 'other';
      }
      updatePayload.label = safeLabel;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch { }
    }, 6000);

    try {
      if (input.is_default) {
        await supabase
          .from('food_addresses')
          .update({ is_default: false })
          .eq('user_id', user.id)
          .abortSignal(controller.signal);
      }

      const { data, error } = await supabase
        .from('food_addresses')
        .update(updatePayload)
        .eq('id', id)
        .eq('user_id', user.id)
        .select(SELECT_COLS)
        .abortSignal(controller.signal)
        .single();

      clearTimeout(timer);
      if (error) {
        if (import.meta.env.DEV) console.warn('[AddressService] update error:', error.message);
        throw new Error('Failed to update address. Please try again.');
      }
      const updated = enrichAddressWithSecondaryPhone(data as FoodAddress);
      if (cleanSecondary !== undefined) {
        saveSecondaryPhoneForAddress(updated.id, cleanSecondary);
        updated.secondary_phone = cleanSecondary || null;
      }
      this.clearCache(user.id);
      return updated;
    } catch (err: any) {
      clearTimeout(timer);
      if (import.meta.env.DEV) console.warn('[AddressService] update exception:', err?.message);
      throw new Error('Failed to update address. Please try again.');
    }
  },

  async remove(id: string): Promise<void> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) throw new Error('Not authenticated');

    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch { }
    }, 6000);

    try {
      const { error } = await supabase
        .from('food_addresses')
        .delete()
        .eq('id', id)
        .eq('user_id', user.id)
        .abortSignal(controller.signal);

      clearTimeout(timer);
      if (error) {
        if (import.meta.env.DEV) console.warn('[AddressService] remove error:', error.message);
        throw new Error('Failed to delete address. Please try again.');
      }
      this.clearCache(user.id);
    } catch (err: any) {
      clearTimeout(timer);
      if (import.meta.env.DEV) console.warn('[AddressService] remove exception:', err?.message);
      throw new Error('Failed to delete address. Please try again.');
    }
  },

  async setDefault(id: string): Promise<void> {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) throw new Error('Not authenticated');

    const controller = new AbortController();
    const timer = setTimeout(() => {
      try {
        controller.abort();
      } catch { }
    }, 6000);

    try {
      await supabase
        .from('food_addresses')
        .update({ is_default: false })
        .eq('user_id', user.id)
        .abortSignal(controller.signal);

      const { error } = await supabase
        .from('food_addresses')
        .update({ is_default: true })
        .eq('id', id)
        .eq('user_id', user.id)
        .abortSignal(controller.signal);

      clearTimeout(timer);
      if (error) {
        if (import.meta.env.DEV) console.warn('[AddressService] setDefault error:', error.message);
        throw new Error('Failed to set default address. Please try again.');
      }
      this.clearCache(user.id);
    } catch (err: any) {
      clearTimeout(timer);
      if (import.meta.env.DEV) console.warn('[AddressService] setDefault exception:', err?.message);
      throw new Error('Failed to set default address. Please try again.');
    }
  },
};
