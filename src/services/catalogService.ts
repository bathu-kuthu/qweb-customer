import { supabase } from '../config/supabase';
import { Store, CatalogItem, Order, CartItem, CartStoreInfo, OrderStatus, Coupon, DeliveryFeeConfig, OrderReviewInput } from '../types';
import { isInsideServiceZone, ZONE_RADIUS_KM } from '../utils/serviceZone';
import { calculateMultiStoreDeliveryFee, getMaxInterStoreDistanceKm, DEFAULT_MULTI_STORE_CONFIG } from '../utils/multiStoreFee';

export interface Promotion {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  discount: string;
  code: string;
  domain: 'food' | 'grocery' | 'all';
  imageUrl: string;
  bgGradient: string;
}

export interface CategoryItem {
  id: string;
  name: string;
  nameTa: string;
  icon: string;
  domain: 'food' | 'grocery' | 'all';
}

export const CATEGORIES: CategoryItem[] = [
  { id: 'all', name: 'All', nameTa: 'அனைத்தும்', icon: '✨', domain: 'all' },
  { id: 'biryani', name: 'Biryani', nameTa: 'பிரியாணி', icon: '🍗', domain: 'food' },
  { id: 'south_indian', name: 'South Indian', nameTa: 'தென்னிந்திய உணவு', icon: '🥞', domain: 'food' },
  { id: 'fast_food', name: 'Burgers & Pizzas', nameTa: 'பர்கர் & பீட்சா', icon: '🍔', domain: 'food' },
  { id: 'starters', name: 'Starters & Grills', nameTa: 'ஸ்டார்ட்டர்ஸ் & கிரில்', icon: '🍖', domain: 'food' },
  { id: 'sweets', name: 'Sweets & Bakes', nameTa: 'இனிப்புகள் & பேக்கரி', icon: '🍰', domain: 'food' },
  { id: 'veg', name: 'Pure Veg', nameTa: 'சுத்த சைவ உணவு', icon: '🥗', domain: 'food' },
  { id: 'vegetables', name: 'Fresh Veggies', nameTa: 'காய்கறிகள்', icon: '🥦', domain: 'grocery' },
  { id: 'fruits', name: 'Fruits', nameTa: 'பழங்கள்', icon: '🍎', domain: 'grocery' },
  { id: 'dairy', name: 'Dairy & Milk', nameTa: 'பால் & டெய்ரி', icon: '🥛', domain: 'grocery' },
  { id: 'snacks', name: 'Snacks & Munchies', nameTa: 'ஸ்நாக்ஸ்', icon: '🍿', domain: 'grocery' },
  { id: 'staples', name: 'Atta, Rice & Oil', nameTa: 'அரிசி, பருப்பு, எண்ணெய்', icon: '🌾', domain: 'grocery' },
];

export const PROMOTIONS: Promotion[] = [
  {
    id: 'c2e72d6c-b249-40c9-8062-a303895852c2',
    title: 'FLAT ₹50 OFF',
    subtitle: 'Order worth ₹500 & save ₹50 instantly!',
    description: 'Valid on QFood Special Restaurant orders above ₹500. Use code INSTANT50.',
    discount: '₹50 OFF',
    code: 'INSTANT50',
    domain: 'food',
    imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=800&auto=format&fit=crop&q=80',
    bgGradient: 'linear-gradient(135deg, #7C008E 0%, #9E00B5 55%, #C028D7 100%)',
  },
  {
    id: 'e1a34b22-8d76-47a1-9a10-b2190cd99101',
    title: '27% EXTRA DISCOUNT',
    subtitle: 'Welcome to Quickora Food!',
    description: 'Get delicious restaurant meals from Amman Mess delivered hot & fresh.',
    discount: '27% OFF',
    code: 'WELCOME27',
    domain: 'food',
    imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=800&auto=format&fit=crop&q=80',
    bgGradient: 'linear-gradient(135deg, #FF6B00 0%, #FF3D00 100%)',
  },
  {
    id: 'b78f9901-231a-450e-88ff-c910283011a0',
    title: '25% OFFER ON GROCERIES',
    subtitle: 'Flash Deal - Ends Soon!',
    description: 'Fresh vegetables, farm eggs, Aavin milk & daily essentials in 15 mins.',
    discount: '25% OFF',
    code: 'GROCERY25',
    domain: 'grocery',
    imageUrl: 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=800&auto=format&fit=crop&q=80',
    bgGradient: 'linear-gradient(135deg, #10B981 0%, #059669 100%)',
  },
  {
    id: 'f9018234-5511-4abc-9922-d01928374655',
    title: 'FLAT ₹50 INSTANT OFF',
    subtitle: 'Save Big on orders above ₹199',
    description: 'Use coupon code QUICKORA50 at checkout for instant cash deduction.',
    discount: '₹50 OFF',
    code: 'QUICKORA50',
    domain: 'all',
    imageUrl: 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=800&auto=format&fit=crop&q=80',
    bgGradient: 'linear-gradient(135deg, #0066FF 0%, #0047B3 100%)',
  },
];

export const SAMPLE_STORES: Store[] = [
  {
    id: 'e821165b-6c98-4cc1-b90b-96f6536bced2',
    name: 'Amman Mess',
    nameTa: 'அம்மன் மெஸ்',
    category: 'food',
    rating: 4.8,
    ratingCount: 1420,
    deliveryTimeMins: 20,
    deliveryTime: '20–25 mins',
    distanceKm: 1.5,
    minOrder: 100,
    cuisine: 'South Indian, Biryani, Dosa, Parotta',
    cuisineTa: 'தென்னிந்திய உணவு & பிரியாணி',
    imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=1200&auto=format&fit=crop&q=80',
    address: 'Near Bus Stand, Punjai Puliyampatti',
    latitude: 11.3528,
    longitude: 77.1686,
    featured: true,
    offers: ['27% OFF • Code: WELCOME27', 'Free Delivery above ₹199'],
    isPureVeg: false,
  },
  {
    id: 'a4a93103-d328-4da9-8530-010c1e003136',
    name: 'Bathu Maligai & Super Store',
    nameTa: 'பத்து மளிகை & சூப்பர் ஸ்டோர்',
    category: 'grocery',
    rating: 4.9,
    ratingCount: 2890,
    deliveryTimeMins: 15,
    deliveryTime: '15 mins',
    distanceKm: 0.8,
    minOrder: 50,
    cuisine: 'Fresh Vegetables, Fruits, Aavin Milk, Staples',
    cuisineTa: 'காய்கறிகள், பால், மளிகை பொருட்கள்',
    imageUrl: 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1200&auto=format&fit=crop&q=80',
    address: 'Bazaar Street, Punjai Puliyampatti',
    latitude: 11.3542,
    longitude: 77.1650,
    featured: true,
    offers: ['25% OFF • Code: GROCERY25', '15 Mins Express'],
    isPureVeg: true,
  },
  {
    id: '1c32be27-9dde-4203-bd43-2272cb184397',
    name: 'Smart Bazar',
    nameTa: 'ஸ்மார்ட் பஜார்',
    category: 'grocery',
    rating: 4.7,
    ratingCount: 1100,
    deliveryTimeMins: 18,
    deliveryTime: '18 mins',
    distanceKm: 1.2,
    minOrder: 80,
    cuisine: 'Apples, Daily Essentials, Spices, Dairy',
    cuisineTa: 'பழங்கள் & வீட்டு உபயோக பொருட்கள்',
    imageUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1527153857715-3908f2ae5e81?w=1200&auto=format&fit=crop&q=80',
    address: 'Central Bus Stand, Puliampatti',
    latitude: 11.3515,
    longitude: 77.1695,
    featured: true,
    offers: ['18 MIN EXPRESS', 'Code: QUICKORA50'],
    isPureVeg: true,
  },
  {
    id: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    name: 'Saravanan Maligai',
    nameTa: 'சரவணன் மளிகை',
    category: 'grocery',
    rating: 4.8,
    ratingCount: 1650,
    deliveryTimeMins: 15,
    deliveryTime: '15 mins',
    distanceKm: 1.1,
    minOrder: 60,
    cuisine: 'Ponni Rice, Dals, Cold-Pressed Oils, Spices',
    cuisineTa: 'பாரம்பரிய மளிகைப் பொருட்கள், பொன்னி அரிசி, பருப்பு & எண்ணெய்',
    imageUrl: 'https://images.unsplash.com/photo-1578916171728-46686eac8d58?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=1200&auto=format&fit=crop&q=80',
    address: 'Main Road, Gandhi Nagar, Punjai Puliyampatti',
    latitude: 11.3532,
    longitude: 77.1618,
    featured: true,
    offers: ['15 MIN EXPRESS', 'Flat ₹50 OFF above ₹199'],
    isPureVeg: true,
  },
  {
    id: '0abf6b68-f50f-4a08-9805-3819630b32b4',
    name: 'QFood Special Restaurant',
    nameTa: 'க்யூ புட் ரெஸ்டாரன்ட்',
    category: 'food',
    rating: 4.7,
    ratingCount: 1890,
    deliveryTimeMins: 25,
    deliveryTime: '22–28 mins',
    distanceKm: 1.8,
    minOrder: 150,
    cuisine: 'Chicken Biryani, Chettinad Gravy, Tandoori',
    cuisineTa: 'சிக்கன் பிரியாணி, செட்டிநாடு ஸ்பெஷல்',
    imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1517433670267-08bbd4be890f?w=1200&auto=format&fit=crop&q=80',
    address: 'Bhavanisagar Road, Punjai Puliampatti',
    latitude: 11.3578,
    longitude: 77.1712,
    featured: true,
    offers: ['₹50 FLAT OFF • Code: INSTANT50', 'Free Delivery above ₹299'],
    isPureVeg: false,
  },
  {
    id: 'f9b2c1d0-445e-4a7f-8833-112233445566',
    name: 'Sri Annapoorna Pure Veg',
    nameTa: 'ஸ்ரீ அன்னபூர்ணா சைவ உணவகம்',
    category: 'food',
    rating: 4.9,
    ratingCount: 2140,
    deliveryTimeMins: 18,
    deliveryTime: '15–20 mins',
    distanceKm: 1.0,
    minOrder: 80,
    cuisine: 'Ghee Roast, Mini Tiffin, Filter Coffee, Meals',
    cuisineTa: 'நெய் ரோஸ்ட், மினி டிபன், பில்டர் காபி',
    imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600&auto=format&fit=crop&q=80',
    bannerUrl: 'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200&auto=format&fit=crop&q=80',
    address: 'Sathy Main Road, Punjai Puliyampatti',
    latitude: 11.3545,
    longitude: 77.1632,
    featured: true,
    offers: ['FLAT ₹50 OFF • Code: QUICKORA50', '100% Pure Veg'],
    isPureVeg: true,
  },
];

export const SAMPLE_CATALOG_ITEMS: CatalogItem[] = [
  {
    id: '188ab83a-08a3-4063-a4b2-49705124dcc8',
    storeId: '0abf6b68-f50f-4a08-9805-3819630b32b4',
    storeName: 'QFood Special Restaurant',
    name: 'Chicken Biryani',
    nameTa: 'சிக்கன் பிரியாணி',
    description: 'Hot fragrant seeraga samba rice cooked with chicken pieces, served with onion raita & brinjal gravy',
    descriptionTa: 'சுவையான சிக்கன் பிரியாணி',
    price: 150,
    originalPrice: 180,
    discountPercentage: 17,
    category: 'biryani',
    isVeg: false,
    rating: 4.8,
    orderCount: 1540,
    imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?w=500&auto=format&fit=crop&q=80',
    ingredients: ['Seeraga Samba Rice', 'Chicken', 'Ghee', 'Spices'],
    isAvailable: true,
  },
  {
    id: '4c2e2b66-28f0-47dd-a416-633a4e315fec',
    storeId: '0abf6b68-f50f-4a08-9805-3819630b32b4',
    storeName: 'QFood Special Restaurant',
    name: 'Chettinad Chicken Gravy',
    nameTa: 'செட்டிநாடு சிக்கன் கிரேவி',
    description: 'Spicy traditional Chettinad curry roasted with freshly ground whole spices',
    descriptionTa: 'செட்டிநாடு மசாலா சிக்கன் கிரேவி',
    price: 280,
    category: 'starters',
    isVeg: false,
    rating: 4.7,
    orderCount: 890,
    imageUrl: 'https://images.unsplash.com/photo-1610057099431-d73a1c9d2f2f?w=500&auto=format&fit=crop&q=80',
    ingredients: ['Country Chicken', 'Chettinad Spices', 'Curry Leaves'],
    isAvailable: true,
  },
  {
    id: '565aa881-1d92-4914-99e7-8ac71957fc5f',
    storeId: 'e821165b-6c98-4cc1-b90b-96f6536bced2',
    storeName: 'Amman Mess',
    name: 'Crispy Special Dosa',
    nameTa: 'மொறுமொறு தோசை',
    description: 'Crisp golden crepe served with 3 coconut chutneys & hot vegetable sambar',
    descriptionTa: 'சுவையான தோசை சாம்பாருடன்',
    price: 50,
    category: 'south_indian',
    isVeg: true,
    rating: 4.9,
    orderCount: 2200,
    imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=500&auto=format&fit=crop&q=80',
    ingredients: ['Fermented Rice Crepe', 'Sambar', 'Coconut Chutney'],
    isAvailable: true,
  },
  {
    id: '922f529d-a47b-47cf-92eb-f45ccd326d91',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Tomato Country (நாட்டு தக்காளி)',
    nameTa: 'நாட்டு தக்காளி',
    description: 'Locally grown pesticide-free ripe red country tomatoes',
    price: 45,
    originalPrice: 55,
    discountPercentage: 18,
    category: 'vegetables',
    isVeg: true,
    unit: '1 kg',
    rating: 4.8,
    orderCount: 3400,
    imageUrl: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'cd52b2da-8f8c-48ee-871f-74b9dd38bf02',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Onion Big (பெரிய வெங்காயம்)',
    nameTa: 'பெரிய வெங்காயம்',
    description: 'Fresh top grade dry red onions',
    price: 30,
    originalPrice: 40,
    discountPercentage: 25,
    category: 'vegetables',
    isVeg: true,
    unit: '1 kg',
    rating: 4.7,
    orderCount: 2900,
    imageUrl: 'https://images.unsplash.com/photo-1618512496248-a07fe83aa8cb?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'e4742623-4f76-4609-8cb6-1c71cae283fe',
    storeId: '1c32be27-9dde-4203-bd43-2272cb184397',
    storeName: 'Smart Bazar',
    name: 'Fresh Washington Apple',
    nameTa: 'ஆப்பிள் பழம்',
    description: 'Crisp, sweet, juicy red apples',
    price: 120,
    originalPrice: 150,
    discountPercentage: 20,
    category: 'fruits',
    isVeg: true,
    unit: '1 kg',
    rating: 4.8,
    orderCount: 1650,
    imageUrl: 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-aavin-milk-001',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Aavin Full Cream Milk (நீல நிற ஆவின் பால்)',
    nameTa: 'ஆவின் பசும்பால்',
    description: 'Fresh pasteurized full cream milk packet, chilled and sealed',
    price: 30,
    originalPrice: 32,
    discountPercentage: 6,
    category: 'dairy',
    isVeg: true,
    unit: '500 ml',
    rating: 4.9,
    orderCount: 4200,
    imageUrl: 'https://images.unsplash.com/photo-1550583724-b2692b85b150?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-farm-eggs-002',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Farm Fresh White Eggs (பண்ணை முட்டை)',
    nameTa: 'பண்ணை முட்டை',
    description: 'Protein rich clean fresh white farm eggs, pack of 6',
    price: 42,
    originalPrice: 48,
    discountPercentage: 12,
    category: 'dairy',
    isVeg: false,
    unit: '6 pcs',
    rating: 4.8,
    orderCount: 3100,
    imageUrl: 'https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-potato-fresh-003',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Baby Potato / உருளைக்கிழங்கு',
    nameTa: 'உருளைக்கிழங்கு',
    description: 'Fresh earthy Nilgiri potatoes for curries and roasts',
    price: 35,
    originalPrice: 45,
    discountPercentage: 22,
    category: 'vegetables',
    isVeg: true,
    unit: '1 kg',
    rating: 4.7,
    orderCount: 2100,
    imageUrl: 'https://images.unsplash.com/photo-1518977676601-b53f82aba655?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-sunflower-oil-004',
    storeId: '1c32be27-9dde-4203-bd43-2272cb184397',
    storeName: 'Smart Bazar',
    name: 'Gold Winner Refined Sunflower Oil',
    nameTa: 'சூரியகாந்தி எண்ணெய்',
    description: 'Fortified with Vitamin A & D for healthy everyday cooking',
    price: 135,
    originalPrice: 155,
    discountPercentage: 13,
    category: 'staples',
    isVeg: true,
    unit: '1 L Pouch',
    rating: 4.9,
    orderCount: 2800,
    imageUrl: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-ponni-rice-005',
    storeId: '1c32be27-9dde-4203-bd43-2272cb184397',
    storeName: 'Smart Bazar',
    name: 'Royal Ponni Boiled Rice (பொன்னி அரிசி)',
    nameTa: 'பொன்னி அரிசி',
    description: 'Premium aged slender grain South Indian boiled rice',
    price: 68,
    originalPrice: 80,
    discountPercentage: 15,
    category: 'staples',
    isVeg: true,
    unit: '1 kg',
    rating: 4.8,
    orderCount: 3600,
    imageUrl: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-maggi-noodles-006',
    storeId: '1c32be27-9dde-4203-bd43-2272cb184397',
    storeName: 'Smart Bazar',
    name: 'Maggi 2-Minute Masala Noodles Pack',
    nameTa: 'மேகி நூடுல்ஸ்',
    description: 'Classic favorite instant noodles with authentic tastemaker seasoning',
    price: 56,
    originalPrice: 60,
    discountPercentage: 7,
    category: 'snacks',
    isVeg: true,
    unit: '4 x 70g Pack',
    rating: 4.9,
    orderCount: 4500,
    imageUrl: 'https://images.unsplash.com/photo-1612927601601-6638404737ce?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'g-banana-yelakki-007',
    storeId: 'a4a93103-d328-4da9-8530-010c1e003136',
    storeName: 'Bathu Maligai & Super Store',
    name: 'Yelakki Banana (ஏலக்கி வாழைப்பழம்)',
    nameTa: 'வாழைப்பழம்',
    description: 'Naturally sweet small aromatic bananas from local farms',
    price: 60,
    originalPrice: 75,
    discountPercentage: 20,
    category: 'fruits',
    isVeg: true,
    unit: '1 kg (Approx 12 pcs)',
    rating: 4.8,
    orderCount: 1900,
    imageUrl: 'https://images.unsplash.com/photo-1571771894821-ce9b6c11b08e?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 's-rice-001',
    storeId: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    storeName: 'Saravanan Maligai',
    name: 'Saravanan Deluxe Ponni Boiled Rice (5 kg)',
    nameTa: 'சரவணன் டீலக்ஸ் பொன்னி அரிசி (5 கிலோ)',
    description: 'Aged premium slender grain South Indian Ponni rice, soft and fluffy',
    price: 320,
    originalPrice: 360,
    discountPercentage: 11,
    category: 'Rice & Grains',
    isVeg: true,
    unit: '5 kg Bag',
    rating: 4.9,
    orderCount: 1250,
    imageUrl: 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 's-dal-002',
    storeId: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    storeName: 'Saravanan Maligai',
    name: 'First Quality Toor Dal / முதல் தர துவரம் பருப்பு',
    nameTa: 'முதல் தர துவரம் பருப்பு',
    description: 'Unpolished protein-rich golden toor dal for traditional sambar & rasam',
    price: 165,
    originalPrice: 185,
    discountPercentage: 10,
    category: 'Pulses & Dals',
    isVeg: true,
    unit: '1 kg',
    rating: 4.8,
    orderCount: 980,
    imageUrl: 'https://images.unsplash.com/photo-1585994192701-f1a505c817ea?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 's-oil-003',
    storeId: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    storeName: 'Saravanan Maligai',
    name: 'Pure Cold-Pressed Gingelly (Sesame) Oil',
    nameTa: 'மரச்செக்கு நல்லெண்ணெய்',
    description: 'Traditional wood-pressed sesame oil with authentic aroma and taste',
    price: 290,
    originalPrice: 330,
    discountPercentage: 12,
    category: 'Oils & Ghee',
    isVeg: true,
    unit: '1 L Bottle',
    rating: 4.9,
    orderCount: 840,
    imageUrl: 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 's-spice-004',
    storeId: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    storeName: 'Saravanan Maligai',
    name: 'Salem Black Pepper & Cumin Combo / மிளகு சீரகம்',
    nameTa: 'மிளகு & சீரகம் காம்போ',
    description: 'Aromatic handpicked whole black pepper and cumin seeds',
    price: 140,
    originalPrice: 165,
    discountPercentage: 15,
    category: 'Spices & Masalas',
    isVeg: true,
    unit: '200 g Combo',
    rating: 4.8,
    orderCount: 620,
    imageUrl: 'https://images.unsplash.com/photo-1596040033229-a9821ebd058d?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 's-sugar-005',
    storeId: 's7a8291b-6b29-4ee2-91f1-3290b82e119a',
    storeName: 'Saravanan Maligai',
    name: 'Organic Country Jaggery Powder / நாட்டு சர்க்கரை',
    nameTa: 'நாட்டு சர்க்கரை',
    description: 'Pure chemical-free golden brown sugarcane jaggery powder',
    price: 85,
    originalPrice: 100,
    discountPercentage: 15,
    category: 'Staples & Sugar',
    isVeg: true,
    unit: '1 kg',
    rating: 4.9,
    orderCount: 1120,
    imageUrl: 'https://images.unsplash.com/photo-1615485290382-441e4d049cb5?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'ann-dosa-001',
    storeId: 'f9b2c1d0-445e-4a7f-8833-112233445566',
    storeName: 'Sri Annapoorna Pure Veg',
    name: 'Special Ghee Roast Dosa / நெய் ரோஸ்ட்',
    nameTa: 'நெய் ரோஸ்ட் தோசை',
    description: 'Crispy golden roast generously brushed with pure cow ghee, served with sambar & 3 chutneys',
    price: 95,
    originalPrice: 110,
    discountPercentage: 14,
    category: 'South Indian',
    isVeg: true,
    rating: 4.9,
    orderCount: 1850,
    imageUrl: 'https://images.unsplash.com/photo-1668236543090-82eba5ee5976?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'ann-tiffin-002',
    storeId: 'f9b2c1d0-445e-4a7f-8833-112233445566',
    storeName: 'Sri Annapoorna Pure Veg',
    name: 'Coimbatore Mini Tiffin Combo / மினி டிபன்',
    nameTa: 'மினி டிபன் காம்போ',
    description: 'Idli (2), Medu Vada, Mini Masala Dosa, Pongal & Kesari with piping hot Filter Coffee',
    price: 165,
    originalPrice: 195,
    discountPercentage: 15,
    category: 'South Indian',
    isVeg: true,
    rating: 4.9,
    orderCount: 2340,
    imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
  {
    id: 'ann-meals-003',
    storeId: 'f9b2c1d0-445e-4a7f-8833-112233445566',
    storeName: 'Sri Annapoorna Pure Veg',
    name: 'Traditional Banana Leaf Meals / முழு சைவ சாப்பாடு',
    nameTa: 'முழு சைவ சாப்பாடு',
    description: 'Steaming Ponni rice, Sambar, Rasam, Karakuzhambu, Kootu, Poriyal, Appalam, Curd & Payasam',
    price: 140,
    originalPrice: 160,
    discountPercentage: 12,
    category: 'Meals',
    isVeg: true,
    rating: 4.8,
    orderCount: 1620,
    imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=500&auto=format&fit=crop&q=80',
    isAvailable: true,
  },
];

let _cachedDeliveryFeeConfigs: Record<string, DeliveryFeeConfig> = {};
const _storesCache: Map<string, { data: Store[]; ts: number }> = new Map();
const _categoriesCache: Map<string, { data: CategoryItem[]; ts: number }> = new Map();
const _itemsCache: Map<string, { data: CatalogItem[]; ts: number }> = new Map();
const _inFlightStores: Map<string, Promise<Store[]>> = new Map();
const _inFlightItems: Map<string, Promise<CatalogItem[]>> = new Map();
const CATALOG_CACHE_TTL_MS = 120_000; // 2 minutes fast SWR cache

function readPersistentCache<T>(key: string): T | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.data) && Date.now() - (parsed.ts || 0) < 600_000) {
      return parsed.data as T;
    }
  } catch {}
  return null;
}

function writePersistentCache<T>(key: string, data: T): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ data, ts: Date.now() }));
  } catch {}
}

const DEFAULT_DELIVERY_FEE_CONFIG: Partial<DeliveryFeeConfig> = {
  base_fee: 30,
  included_km: 2,
  fee_per_km: 14,
  minimum_fee: 30,
  maximum_fee: null,
  gst_percentage: 18,
  is_active: true,
};

async function resolveAuthUserId(explicitUserId?: string): Promise<string | null> {
  if (explicitUserId && explicitUserId !== 'guest' && explicitUserId.trim()) {
    return explicitUserId.trim();
  }
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.user?.id) return session.user.id;
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  } catch {
    return null;
  }
}

function generateSecureIdempotencyKey(): string {
  if (typeof window !== 'undefined' && window.crypto?.randomUUID) {
    return `ord_${window.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = new Uint8Array(8);
    window.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `ord_${hex}`;
  }
  throw new Error('Secure random generator unavailable.');
}

const CATEGORY_SLUG_LABELS: Record<string, string> = {
  vegetables: 'Fresh Vegetables',
  fruits: 'Fresh Fruits',
  dairy: 'Dairy & Milk',
  staples: 'Atta, Rice & Oil',
  snacks: 'Snacks & Munchies',
  biryani: 'Biryani',
  south_indian: 'South Indian',
  fast_food: 'Burgers & Pizzas',
  starters: 'Starters & Grills',
  sweets: 'Sweets & Bakes',
  veg: 'Pure Veg',
};

export function formatCategoryDisplay(rawCat?: string | null, fallback = 'General'): string {
  if (!rawCat) return fallback;
  const trimmed = rawCat.trim();
  if (!trimmed || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmed)) {
    return fallback;
  }
  const slugMatch = CATEGORY_SLUG_LABELS[trimmed.toLowerCase()];
  if (slugMatch) return slugMatch;
  if (trimmed === trimmed.toLowerCase() && trimmed.includes('_')) {
    return trimmed
      .split('_')
      .map(w => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return trimmed;
}

export function extractPackSize(rawUnit?: string | null, name?: string | null, description?: string | null): string {
  if (rawUnit && rawUnit.trim()) return rawUnit.trim();
  const unitRegex = /\b(\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|ml|l|ltr|litre|pc|pcs|pack|packs|bag|bottle|pouch|dozen|box))\b/i;
  const fromName = name?.match(unitRegex)?.[1];
  if (fromName) return fromName;
  const fromDesc = description?.match(unitRegex)?.[1];
  if (fromDesc) return fromDesc;
  return '1 Pack';
}

function resolveIsPureVeg(dbFlag: any, storeName?: string | null): boolean {
  if (typeof dbFlag === 'boolean') return dbFlag;
  const lower = (storeName || '').toLowerCase();
  if (/non[\s-]*veg/i.test(lower)) return false;
  return /\b(pure\s*veg|saiva|சைவ)\b/i.test(lower);
}

export const CatalogService = {
  // Real-DB-only getters (no mock store / mock dish fallbacks)
  getStores(_category?: 'food' | 'grocery'): Store[] {
    return [];
  },

  getStoreById(_id: string): Store | undefined {
    return undefined;
  },

  getItemsByStore(_storeId: string): CatalogItem[] {
    return [];
  },

  getItemsByDomain(_domain: 'food' | 'grocery'): CatalogItem[] {
    return [];
  },

  getTopDishes(): CatalogItem[] {
    return [];
  },

  getPromotions(_domain?: 'food' | 'grocery' | 'all'): Promotion[] {
    return [];
  },

  async fetchLivePromotions(domain: 'food' | 'grocery' = 'grocery'): Promise<Promotion[]> {
    try {
      const { data, error } = await supabase
        .from('promotions')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });

      if (!error && data && data.length > 0) {
        const filtered = data.filter((p: any) => p.store_type === domain || p.store_type === 'all');
        if (filtered.length > 0) {
          return filtered.map((p: any) => {
            const title = (p.title || '').trim();
            const sub = (p.subtitle || '').trim();
            const desc = (p.description || '').trim();

            const pctMatch =
              title.match(/(\d+\s*%(\s*OFF)?)/i) ||
              sub.match(/(\d+\s*%(\s*OFF)?)/i);
            const flatMatch =
              title.match(/(?:Rs\.?|₹|Flat)\s*(\d+)/i) ||
              sub.match(/(?:get|flat|off)\s*(?:Rs\.?|₹)?\s*(\d+)/i);
            const discount = pctMatch
              ? pctMatch[1].toUpperCase().includes('OFF')
                ? pctMatch[1].toUpperCase()
                : `${pctMatch[1].replace(/\s+/g, '')} OFF`
              : flatMatch
                ? `₹${flatMatch[1]} OFF`
                : domain === 'grocery'
                  ? '25% OFF'
                  : 'SPECIAL OFFER';

            const explicitCode =
              title.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i)?.[1] ||
              sub.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
              desc.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
              (/^[A-Z0-9_-]{4,20}$/.test(title) ? title : null);

            return {
              id: p.id,
              title: title || 'SPECIAL OFFER',
              subtitle: sub || 'Fresh & Fast',
              description: desc || 'Get daily essentials & favorites delivered fast.',
              discount,
              code: explicitCode ? explicitCode.toUpperCase() : '',
              domain,
              imageUrl: p.image_url || 'https://images.unsplash.com/photo-1610348725531-843dff563e2c?w=800&auto=format&fit=crop&q=80',
              bgGradient: 'linear-gradient(135deg, #7C008E 0%, #9E00B5 55%, #C028D7 100%)',
            };
          });
        }
      }
    } catch (e) {
      console.warn('[Live Promotions Fetch Notice]', e);
    }
    return [];
  },

  // ─── FEE CALCULATION & DISTANCE HELPERS ──────────────────────────────────
  calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371; // Earth's radius in km
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Number((R * c).toFixed(1));
  },

  async fetchDeliveryFeeConfig(
    domain: 'food' | 'grocery' = 'food',
    strict = false
  ): Promise<Partial<DeliveryFeeConfig>> {
    if (!strict && _cachedDeliveryFeeConfigs[domain]) {
      return _cachedDeliveryFeeConfigs[domain];
    }
    try {
      const { data, error } = await supabase
        .from('delivery_fee_config')
        .select('*')
        .eq('is_active', true);

      if (error) throw error;

      if (data && data.length > 0) {
        for (const row of data as DeliveryFeeConfig[]) {
          if (row.service_type) {
            _cachedDeliveryFeeConfigs[row.service_type] = row;
          }
        }
        const matched =
          (data as DeliveryFeeConfig[]).find(r => r.service_type === domain) ||
          (data as DeliveryFeeConfig[])[0];
        if (matched) return matched;
      }

      // Resilient canonical fallback matching Android FeeConfigService.getFreshDeliveryForBilling
      return _cachedDeliveryFeeConfigs[domain] || DEFAULT_DELIVERY_FEE_CONFIG;
    } catch (err: any) {
      console.warn('[CatalogService] Live delivery fee config notice, using canonical fallback:', err?.message || err);
      return _cachedDeliveryFeeConfigs[domain] || DEFAULT_DELIVERY_FEE_CONFIG;
    }
  },

  calculateDeliveryFee(
    distanceKm: number,
    config?: Partial<DeliveryFeeConfig>
  ): { deliveryFee: number; deliveryTime: string; gstAmount: number; isGstApplicable: boolean; totalDeliveryCharge: number } {
    const activeCfg = config || _cachedDeliveryFeeConfigs['food'] || DEFAULT_DELIVERY_FEE_CONFIG;
    const baseFee = Number(activeCfg.base_fee ?? 30);
    const includedKm = Number(activeCfg.included_km ?? 2);
    const feePerKm = Number(activeCfg.fee_per_km ?? 14);
    const minFee = Number(activeCfg.minimum_fee ?? baseFee);
    const maxFee = activeCfg.maximum_fee != null ? Number(activeCfg.maximum_fee) : null;
    const gstPercentage = Number(activeCfg.gst_percentage ?? 18);

    const safeDist = Math.max(0, Number(distanceKm) || 0);
    const extraKm = Math.max(0, safeDist - includedKm);
    const calculatedFee = Number((baseFee + extraKm * feePerKm).toFixed(2));
    let deliveryFee = Math.max(minFee, calculatedFee);
    if (maxFee != null && maxFee >= minFee) {
      deliveryFee = Math.min(maxFee, deliveryFee);
    }
    deliveryFee = Number(deliveryFee.toFixed(2));

    let gstAmount = 0;
    let isGstApplicable = false;
    if (gstPercentage > 1) {
      gstAmount = Number(((deliveryFee * gstPercentage) / 100).toFixed(2));
      isGstApplicable = true;
    }
    const totalDeliveryCharge = Number((deliveryFee + gstAmount).toFixed(2));

    let deliveryTime = '10 mins';
    if (safeDist > includedKm) {
      deliveryTime = `${10 + Math.ceil(extraKm) * 5} mins`;
    }

    return {
      deliveryFee,
      deliveryTime,
      gstAmount,
      isGstApplicable,
      totalDeliveryCharge,
    };
  },

  // ─── REALTIME SUPABASE DATA LOADERS (WITH FAST SWR CACHE) ─────────────────
  getCachedStores(domain: 'food' | 'grocery' = 'food'): Store[] {
    const mem = _storesCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<Store[]>(`qkr_cache_stores_${domain}`) || [];
  },

  getCachedCategories(domain: 'food' | 'grocery' = 'food'): CategoryItem[] {
    const mem = _categoriesCache.get(domain);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<CategoryItem[]>(`qkr_cache_cats_${domain}`) || [];
  },

  getCachedItems(storeId?: string, domain?: 'food' | 'grocery'): CatalogItem[] {
    const key = storeId ? `store:${storeId}` : `domain:${domain || 'all'}`;
    const mem = _itemsCache.get(key);
    if (mem && mem.data.length > 0) return mem.data;
    return readPersistentCache<CatalogItem[]>(`qkr_cache_items_${key}`) || [];
  },

  async warmInitialCatalog(userLat = 11.3530, userLng = 77.1610): Promise<void> {
    try {
      await Promise.all([
        this.fetchLiveStores('food', userLat, userLng),
        this.fetchLiveStores('grocery', userLat, userLng),
        this.fetchLiveCategories('food'),
        this.fetchLiveCategories('grocery'),
      ]);
    } catch {
      // Non-fatal background warm
    }
  },

  async fetchLiveCategories(domain: 'food' | 'grocery' = 'food', forceFresh = false): Promise<CategoryItem[]> {
    const cached = _categoriesCache.get(domain);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }
    const persisted = !forceFresh ? readPersistentCache<CategoryItem[]>(`qkr_cache_cats_${domain}`) : null;

    const fetchTask = async (): Promise<CategoryItem[]> => {
      try {
        const { data, error } = await supabase
          .from('categories')
          .select('*')
          .eq('store_type', domain)
          .eq('is_active', true)
          .order('sort_order', { ascending: true });

        if (!error && data && data.length > 0) {
          const mapped = data.map((c: any) => ({
            id: c.id,
            name: c.name,
            nameTa: c.name_ta || c.name,
            icon: c.icon || (domain === 'food' ? '🍲' : '🛒'),
            domain,
          }));
          _categoriesCache.set(domain, { data: mapped, ts: Date.now() });
          writePersistentCache(`qkr_cache_cats_${domain}`, mapped);
          return mapped;
        }
      } catch (e) {
        console.warn('[Live Categories Fetch Notice]', e);
      }
      return CATEGORIES.filter(c => c.domain === domain || c.domain === 'all');
    };

    if (persisted && persisted.length > 0) {
      _categoriesCache.set(domain, { data: persisted, ts: Date.now() });
      void fetchTask();
      return persisted;
    }

    return fetchTask();
  },

  async fetchLiveStores(domain?: 'food' | 'grocery', userLat = 11.3530, userLng = 77.1610, forceFresh = false): Promise<Store[]> {
    const cacheKey = domain || 'all';
    const cached = _storesCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }

    if (!forceFresh && _inFlightStores.has(cacheKey)) {
      return _inFlightStores.get(cacheKey)!;
    }

    const promise = (async () => {
      try {
        // Fetch fee config and stores IN PARALLEL instead of sequentially!
        let query = supabase.from('stores').select('*').eq('is_active', true);
        if (domain) {
          query = query.eq('store_type', domain);
        }
        const [feeCfg, { data, error }] = await Promise.all([
          this.fetchDeliveryFeeConfig(domain || 'food', false),
          query.order('rating', { ascending: false }),
        ]);

        if (!error && Array.isArray(data)) {
          const mapped: Store[] = data.map((d: any) => {
            let dist = 1.5;
            if (d.latitude && d.longitude) {
              dist = this.calculateDistance(userLat, userLng, Number(d.latitude), Number(d.longitude));
            }
            const feeResult = this.calculateDeliveryFee(dist, feeCfg);

            return {
              id: d.id,
              name: d.name,
              nameTa: d.name_ta || d.name,
              category: d.store_type || 'food',
              rating: Number(d.rating) || 4.8,
              ratingCount: d.order_count || 120,
              deliveryTimeMins: parseInt(feeResult.deliveryTime) || 20,
              deliveryTime: feeResult.deliveryTime,
              deliveryFee: feeResult.deliveryFee,
              distanceKm: dist,
              minOrder: d.min_order != null ? Number(d.min_order) : undefined,
              cuisine: d.description || (d.store_type === 'grocery' ? 'Fresh Groceries & Daily Essentials' : 'Biryani, South Indian & Chettinad'),
              cuisineTa: d.description_ta || 'சுவையான உணவு & பிரியாணி',
              imageUrl: d.image_url || 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80',
              bannerUrl: d.banner_url || d.image_url,
              address: d.address || 'Punjai Puliyampatti',
              latitude: d.latitude,
              longitude: d.longitude,
              is_active: d.is_active,
              isActive: d.is_active,
              featured: true,
              offers: Array.isArray(d.offers) && d.offers.length > 0 ? d.offers : undefined,
              isPureVeg: resolveIsPureVeg(d.is_pure_veg, d.name),
            };
          });
          _storesCache.set(cacheKey, { data: mapped, ts: Date.now() });
          writePersistentCache(`qkr_cache_stores_${cacheKey}`, mapped);
          return mapped;
        }
        if (error) {
          throw error;
        }
      } catch (e) {
        console.warn('[Live Stores Fetch Notice]', e);
      } finally {
        _inFlightStores.delete(cacheKey);
      }
      return cached?.data || readPersistentCache<Store[]>(`qkr_cache_stores_${cacheKey}`) || [];
    })();

    _inFlightStores.set(cacheKey, promise);
    return promise;
  },

  async fetchStoreDetails(storeId: string): Promise<Store | null> {
    try {
      const { data, error } = await supabase
        .from('stores')
        .select('*')
        .eq('id', storeId)
        .maybeSingle();

      if (!error && data) {
        const feeCfg = await this.fetchDeliveryFeeConfig(data.store_type === 'grocery' ? 'grocery' : 'food', false);
        const dist = data.latitude && data.longitude ? this.calculateDistance(11.3530, 77.1610, Number(data.latitude), Number(data.longitude)) : 1.5;
        const feeResult = this.calculateDeliveryFee(dist, feeCfg);
        return {
          id: data.id,
          name: data.name,
          nameTa: data.name_ta || data.name,
          category: data.store_type || 'food',
          rating: Number(data.rating) || 4.8,
          ratingCount: data.order_count || 120,
          deliveryTimeMins: parseInt(feeResult.deliveryTime) || 20,
          deliveryTime: feeResult.deliveryTime,
          deliveryFee: feeResult.deliveryFee,
          distanceKm: dist,
          minOrder: data.min_order != null ? Number(data.min_order) : undefined,
          cuisine: data.description || 'Authentic Food & Delicacies',
          imageUrl: data.image_url || 'https://images.unsplash.com/photo-1589302168068-964664d93dc0?w=600&auto=format&fit=crop&q=80',
          bannerUrl: data.banner_url || data.image_url,
          address: data.address || 'Punjai Puliyampatti',
          latitude: data.latitude,
          longitude: data.longitude,
          is_active: data.is_active,
          isActive: data.is_active,
          featured: true,
          offers: Array.isArray(data.offers) && data.offers.length > 0 ? data.offers : undefined,
          isPureVeg: resolveIsPureVeg(data.is_pure_veg, data.name),
        };
      }
    } catch {
      // fallback
    }
    return this.getStoreById(storeId) || null;
  },

  async fetchLiveItems(storeId?: string, domain?: 'food' | 'grocery', forceFresh = false): Promise<CatalogItem[]> {
    const cacheKey = storeId ? `store:${storeId}` : `domain:${domain || 'all'}`;
    const cached = _itemsCache.get(cacheKey);
    if (!forceFresh && cached && Date.now() - cached.ts < CATALOG_CACHE_TTL_MS) {
      return cached.data;
    }

    if (!forceFresh && _inFlightItems.has(cacheKey)) {
      return _inFlightItems.get(cacheKey)!;
    }

    const promise = (async () => {
      try {
        let query = supabase
          .from('catalog_items')
          .select('*, categories(id, name, name_ta, icon), store:stores!inner(id, name, store_type, is_active)')
          .eq('is_available', true)
          .eq('stores.is_active', true);
        if (storeId) {
          query = query.eq('store_id', storeId);
        }
        if (domain) {
          query = query.eq('stores.store_type', domain);
        }
        const { data, error } = await query.order('order_count', { ascending: false });
        if (!error && data && data.length > 0) {
          const mapped: CatalogItem[] = data.map((d: any) => {
            const basePrice = Number(d.price) || 0;
            const selling = d.selling_price !== null && d.selling_price !== undefined ? Number(d.selling_price) : null;
            const effectivePrice = selling !== null && !Number.isNaN(selling) ? selling : basePrice;
            const origPrice =
              selling !== null && basePrice > selling
                ? basePrice
                : d.original_price
                  ? Number(d.original_price)
                  : undefined;

            return {
              id: d.id,
              storeId: d.store_id,
              storeName: d.store?.name || 'Quickora Merchant',
              name: d.name,
              nameTa: d.name_ta || d.name,
              description: d.description || '',
              descriptionTa: d.description_ta || '',
              price: effectivePrice,
              originalPrice: origPrice,
              discountPercentage: d.discount_percentage ? Number(d.discount_percentage) : undefined,
              category: formatCategoryDisplay(d.categories?.name || d.category_id, d.store?.store_type === 'grocery' ? 'Groceries' : 'Specialties'),
              categoryIcon: d.categories?.icon || null,
              isVeg: d.is_veg !== null ? Boolean(d.is_veg) : true,
              unit: extractPackSize(d.unit, d.name, d.description),
              rating: Number(d.rating) || 4.8,
              orderCount: d.order_count ?? 0,
              imageUrl: d.image_url || 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=500&auto=format&fit=crop&q=80',
              isAvailable: true,
            };
          });
          _itemsCache.set(cacheKey, { data: mapped, ts: Date.now() });
          writePersistentCache(`qkr_cache_items_${cacheKey}`, mapped);
          return mapped;
        }
        if (error) {
          throw error;
        }
      } catch (e) {
        console.warn('[Live Catalog Items Fetch Notice]', e);
      } finally {
        _inFlightItems.delete(cacheKey);
      }
      return cached?.data || readPersistentCache<CatalogItem[]>(`qkr_cache_items_${cacheKey}`) || [];
    })();

    _inFlightItems.set(cacheKey, promise);
    return promise;
  },



  // ── Coupon Validation & Quota Checking (Strictly matched to Android CatalogService) ──
  async validateCoupon(
    code: string,
    storeId?: string,
    subtotal: number = 0,
    userId?: string
  ): Promise<{
    valid: boolean;
    coupon?: Coupon;
    discount?: number;
    message?: string;
  }> {
    try {
      const cleanCode = code.trim().toUpperCase();
      if (!cleanCode) {
        return { valid: false, message: 'Please enter a coupon code.' };
      }

      const resolvedUserId = await resolveAuthUserId(userId);

      // 1. Authoritative lookup in live Supabase promotions & offers tables (fail closed on DB errors)
      let coupon: Coupon | undefined = undefined;
      const nowIso = new Date().toISOString();

      const promosPromise = supabase
        .from('promotions')
        .select('*')
        .eq('is_active', true);

      const offersPromise = supabase
        .from('offers')
        .select('*')
        .eq('is_active', true);

      const [promosRes, offersRes] = await Promise.all([promosPromise, offersPromise]);

      if (promosRes.error && (promosRes.error as any).code !== 'PGRST205') {
        return { valid: false, message: 'Unable to validate coupon at this time.' };
      }

      const promos = promosRes.data;
      if (promos && promos.length > 0) {
        const matchingPromo =
          promos.find((p: any) => {
            if (p.valid_until && new Date(p.valid_until).toISOString() < nowIso) return false;
            const pCode = (p.promo_code || '').trim().toUpperCase();
            const t = (p.title || '').trim().toUpperCase();
            const sub = (p.subtitle || '').toUpperCase();
            const desc = (p.description || '').toUpperCase();
            const matchesCode =
              pCode === cleanCode ||
              t === cleanCode ||
              sub.includes(`USE: ${cleanCode}`) ||
              sub.includes(`USE:${cleanCode}`) ||
              desc.includes(`[CODE: ${cleanCode}]`) ||
              desc.includes(`CODE: ${cleanCode}`);
            return matchesCode && (!p.store_id || !storeId || p.store_id === storeId);
          }) || promos.find((p: any) => (p.promo_code || p.title || '').trim().toUpperCase() === cleanCode);

        if (matchingPromo) {
          const sub = matchingPromo.subtitle || '';
          const desc = matchingPromo.description || '';
          let discountValue = matchingPromo.discount_value != null ? Number(matchingPromo.discount_value) : 0;
          let minOrder = matchingPromo.min_order_amount != null ? Number(matchingPromo.min_order_amount) : 0;
          let discountType: 'fixed' | 'percentage' =
            matchingPromo.discount_type === 'percentage' ? 'percentage' : 'fixed';
          let maxDiscount: number | null =
            matchingPromo.max_discount_amount != null ? Number(matchingPromo.max_discount_amount) : null;

          if (!minOrder) {
            const minMatch =
              sub.match(/Add\s+(?:Rs\.?|₹)?\s*(\d+)/i) ||
              sub.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i) ||
              sub.match(/above\s+(?:Rs\.?|₹)?\s*(\d+)/i) ||
              desc.match(/min(?:imum)?\s+(?:order\s+)?(?:of\s+)?(?:Rs\.?|₹)?\s*(\d+)/i);
            if (minMatch) minOrder = Number(minMatch[1]);
          }

          if (!discountValue) {
            const discFixedMatch =
              sub.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i) ||
              desc.match(/(?:Rs\.?|₹)\s*(\d+)\s+(?:instant|flat|off|discount)/i);
            const discPercentMatch =
              (matchingPromo.title || '').match(/(\d+)%/i) ||
              sub.match(/(\d+)%\s*off/i) ||
              desc.match(/(\d+)%\s*off/i);

            if (discPercentMatch) {
              discountType = 'percentage';
              discountValue = Number(discPercentMatch[1]);
              const maxMatch = desc.match(/up\s+to\s+(?:Rs\.?|₹)?\s*(\d+)/i) || sub.match(/up\s+to\s+(?:Rs\.?|₹)?\s*(\d+)/i);
              if (maxMatch && !maxDiscount) maxDiscount = Number(maxMatch[1]);
            } else if (discFixedMatch) {
              discountType = 'fixed';
              discountValue = Number(discFixedMatch[1]);
            }
          }

          if (discountValue > 0) {
            coupon = {
              id: matchingPromo.id,
              code: cleanCode,
              store_id: matchingPromo.store_id,
              domain: matchingPromo.store_type || 'food',
              discount_type: discountType,
              discount_value: discountValue,
              min_order_amount: minOrder,
              max_discount_amount: maxDiscount,
              start_date: matchingPromo.created_at,
              end_date: matchingPromo.valid_until || undefined,
              is_active: matchingPromo.is_active,
              source: 'promotions',
            };
          }
        }
      }

      if (!coupon && !offersRes.error && offersRes.data && offersRes.data.length > 0) {
        const matchedOffers = offersRes.data.filter((o: any) => {
          const desc = (o.description || '').toUpperCase();
          const name = (o.name || '').toUpperCase();
          return (
            desc.includes(`[CODE: ${cleanCode}]`) ||
            name.includes(`[${cleanCode}]`) ||
            name.includes(`(${cleanCode})`)
          );
        });

        for (const o of matchedOffers) {
          const { data: targets } = await supabase
            .from('offer_targets')
            .select('store_id')
            .eq('offer_id', o.id)
            .limit(5);
          const storeIds = (targets || []).map((t: any) => t.store_id).filter(Boolean);
          if (storeId && storeIds.length > 0 && !storeIds.includes(storeId)) {
            continue;
          }

          const isPct = o.offer_type === 'percentage_discount' || o.offer_type === 'percentage';
          coupon = {
            id: o.id,
            code: cleanCode,
            store_id: storeIds[0],
            domain: o.domain || 'food',
            discount_type: isPct ? 'percentage' : 'fixed',
            discount_value: Number(o.discount_value) || 0,
            min_order_amount: Number(o.min_order_amount) || 0,
            max_discount_amount: o.max_discount_amount != null ? Number(o.max_discount_amount) : null,
            start_date: o.start_at,
            end_date: o.end_at,
            is_active: o.is_active,
            source: 'offers',
          };
          break;
        }
      }

      if (!coupon) {
        return { valid: false, message: 'Invalid or expired coupon code.' };
      }

      if (coupon.store_id && storeId && coupon.store_id !== storeId) {
        return { valid: false, message: 'This coupon is not applicable for this restaurant.' };
      }

      // 2. Check date validity if start/end dates specified
      const now = new Date();
      if (coupon.start_date && new Date(coupon.start_date) > now) {
        return { valid: false, message: 'This coupon is not active yet.' };
      }
      if (coupon.end_date && new Date(coupon.end_date) < now) {
        return { valid: false, message: 'This coupon has expired.' };
      }

      // 3. Check minimum order subtotal
      if (subtotal < (coupon.min_order_amount || 0)) {
        return {
          valid: false,
          message: `Minimum order amount of ₹${coupon.min_order_amount} required to use this coupon.`,
        };
      }

      // 4. Enforce weekly (last 7 days) and monthly (last 30 days) usage limits per authenticated user (fail closed on DB errors)
      if (resolvedUserId) {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

        const { data: redemptions, error: rError } = await supabase
          .from('coupon_redemptions')
          .select('id, redeemed_at')
          .eq('coupon_id', coupon.id)
          .eq('user_id', resolvedUserId)
          .gte('redeemed_at', thirtyDaysAgo);

        if (rError && (rError as any).code !== 'PGRST205') {
          return {
            valid: false,
            message: 'Unable to verify coupon usage limit right now. Please try again.',
          };
        }

        if (redemptions) {
          const weeklyCount = redemptions.filter((r: any) => r.redeemed_at >= sevenDaysAgo).length;
          const monthlyCount = redemptions.length;

          if (weeklyCount >= (coupon.weekly_limit_per_user || 2)) {
            return {
              valid: false,
              message: `You have reached the weekly limit (${coupon.weekly_limit_per_user || 2}) for this coupon.`,
            };
          }
          if (monthlyCount >= (coupon.monthly_limit_per_user || 5)) {
            return {
              valid: false,
              message: `You have reached the monthly limit (${coupon.monthly_limit_per_user || 5}) for this coupon.`,
            };
          }
        }
      }

      // 5. Calculate authoritative discount clamped to subtotal
      let discount = 0;
      if (coupon.discount_type === 'percentage') {
        const pct = Math.min(100, Math.max(0, Number(coupon.discount_value) || 0));
        discount = Math.round((subtotal * pct) / 100);
        if (coupon.max_discount_amount && discount > coupon.max_discount_amount) {
          discount = coupon.max_discount_amount;
        }
      } else {
        discount = Math.max(0, Number(coupon.discount_value) || 0);
      }
      discount = Number(Math.min(discount, Math.max(0, subtotal)).toFixed(2));

      return {
        valid: true,
        coupon,
        discount,
      };
    } catch {
      return { valid: false, message: 'Unable to validate coupon at this time.' };
    }
  },

  // ── Authoritative Order Placement (Matches Android CatalogService.placeOrder schema) ──
  async placeOrder(payload: {
    userId: string;
    domain: 'food' | 'grocery';
    storeId?: string;
    storeName?: string;
    items: CartItem[];
    subtotal: number;
    deliveryFee: number;
    gst?: number;
    discount?: number;
    total: number;
    deliveryAddress: string;
    deliveryAddressId?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    storeLat?: number;
    storeLng?: number;
    customerName?: string;
    customerPhone: string;
    deliveryNotes?: string;
    paymentMethod: 'cod' | 'cashfree' | 'upi';
    appliedCouponId?: string;
    appliedCouponCode?: string;
    distanceKm?: number;
    idempotencyKey?: string;
  }): Promise<Order> {
    // 1. Authoritative user resolution (require active authenticated session)
    const { data: { session } } = await supabase.auth.getSession();
    const effectiveUserId = session?.user?.id;
    if (!effectiveUserId) {
      throw new Error('You must be logged in to place an order.');
    }

    // 1b. Require a real saved address record with valid map coordinates
    const hasCoords =
      typeof payload.deliveryLat === 'number' &&
      Number.isFinite(payload.deliveryLat) &&
      typeof payload.deliveryLng === 'number' &&
      Number.isFinite(payload.deliveryLng);

    if (!payload.deliveryAddressId || !payload.deliveryAddress?.trim() || !hasCoords) {
      throw new Error('Please select a saved delivery address pinned on the map before placing an order.');
    }

    const { data: verifiedAddr, error: addrCheckErr } = await supabase
      .from('food_addresses')
      .select('id, user_id')
      .eq('id', payload.deliveryAddressId)
      .eq('user_id', effectiveUserId)
      .maybeSingle();

    if (addrCheckErr || !verifiedAddr) {
      throw new Error('Selected delivery address was not found in your saved addresses. Please select or add an address on the map.');
    }

    const storeId = payload.storeId || payload.items[0]?.item?.storeId || '';
    const storeName = payload.storeName || payload.items[0]?.storeName || 'Quickora Store';
    const idempotencyKey = payload.idempotencyKey || generateSecureIdempotencyKey();
    const paymentRef = `${payload.paymentMethod === 'cod' ? 'COD' : 'UPI'}_${idempotencyKey.slice(0, 8)}`;

    // 2. Pre-order Inventory, Store & Cross-Store Cart Validation
    if (!storeId || storeId === 'default_store') {
      throw new Error('Please select a valid store to place your order.');
    }

    // Backend Single-Store Constraint: verify that all submitted items belong to storeId
    for (const item of payload.items) {
      const itemStoreId = item.item?.storeId;
      if (itemStoreId && itemStoreId !== storeId) {
        throw new Error(`Cross-store order rejected. Item "${item.item?.name || 'Unknown'}" belongs to a different store.`);
      }
    }

    const { data: storeData, error: storeError } = await supabase
      .from('stores')
      .select('id, name, is_active, latitude, longitude')
      .eq('id', storeId)
      .maybeSingle();

    if (storeError) {
      console.error('[CatalogService] Store lookup failed:', storeError);
      throw new Error('Unable to verify store availability. Please check your connection and try again.');
    }

    if (!storeData) {
      throw new Error('The selected store was not found or is no longer available.');
    }

    if (storeData.is_active === false) {
      throw new Error(`${storeData.name || 'This store'} is currently closed and not accepting orders.`);
    }

    // Validate cart items
    if (!payload.items || payload.items.length === 0) {
      throw new Error('Your cart is empty. Please add items to place an order.');
    }

    const itemIds = payload.items.map(i => i.item?.id).filter(Boolean);
    if (itemIds.length !== payload.items.length) {
      throw new Error('One or more items in your cart are invalid. Please refresh the store menu.');
    }

    const { data: liveItems, error: itemsError } = await supabase
      .from('catalog_items')
      .select('id, name, price, selling_price, store_id, is_available')
      .in('id', itemIds);

    if (itemsError) {
      console.error('[CatalogService] Item lookup failed:', itemsError);
      throw new Error('Unable to verify item availability. Please try again.');
    }

    if (!liveItems || liveItems.length === 0) {
      throw new Error('None of the items in your cart could be found in the store catalog.');
    }

    // Ensure every single item in the cart was found in the database
    const liveItemMap = new Map(liveItems.map(item => [item.id, item]));
    const missingCartItems = payload.items.filter(i => !liveItemMap.has(i.item.id));
    if (missingCartItems.length > 0) {
      const missingNames = missingCartItems.map(i => i.item.name || 'Unknown item').join(', ');
      throw new Error(`The following item(s) are no longer listed in this store's catalog: ${missingNames}`);
    }

    // Backend Cross-Store Boundary check on live database records
    const crossStoreItems = liveItems.filter(item => item.store_id && item.store_id !== storeId);
    if (crossStoreItems.length > 0) {
      const crossNames = crossStoreItems.map(item => item.name).join(', ');
      throw new Error(`Cross-store order rejected. The following item(s) belong to a different store: ${crossNames}`);
    }

    // Ensure every item is available (inventory source of truth: is_available)
    const unavailableItems = liveItems.filter(item => item.is_available === false);
    if (unavailableItems.length > 0) {
      const unavailableNames = unavailableItems.map(item => item.name).join(', ');
      throw new Error(`The following item(s) are currently out of stock: ${unavailableNames}`);
    }

    // Validate quantities and authoritatively recompute subtotal from live database prices
    let authoritativeSubtotal = 0;
    const formattedItems = payload.items.map(i => {
      const qty = Number(i.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
        throw new Error(`Invalid quantity for "${i.item.name || 'item'}". Please adjust your cart.`);
      }
      const live = liveItemMap.get(i.item.id);
      const rawUnitPrice =
        live?.selling_price != null
          ? Number(live.selling_price)
          : live?.price != null
            ? Number(live.price)
            : NaN;
      if (!Number.isFinite(rawUnitPrice) || rawUnitPrice < 0) {
        throw new Error(`Invalid item price for "${live?.name || i.item.name}". Please refresh the menu.`);
      }
      authoritativeSubtotal += rawUnitPrice * qty;
      return {
        id: i.item.id,
        name: live?.name || i.item.name,
        quantity: qty,
        price: rawUnitPrice,
        isVeg: i.item.isVeg,
        image_url: i.item.imageUrl,
      };
    });
    authoritativeSubtotal = Number(authoritativeSubtotal.toFixed(2));

    // Authoritatively calculate delivery distance, live DB fee config, GST, and coupon discount
    const storeLat = storeData.latitude != null ? Number(storeData.latitude) : payload.storeLat;
    const storeLng = storeData.longitude != null ? Number(storeData.longitude) : payload.storeLng;
    const hasDeliveryCoords =
      typeof payload.deliveryLat === 'number' &&
      typeof payload.deliveryLng === 'number' &&
      Number.isFinite(payload.deliveryLat) &&
      Number.isFinite(payload.deliveryLng);
    const hasStoreCoords =
      typeof storeLat === 'number' &&
      typeof storeLng === 'number' &&
      Number.isFinite(storeLat) &&
      Number.isFinite(storeLng);

    if (!hasDeliveryCoords) {
      throw new Error('Valid delivery coordinates are required to place an order.');
    }

    if (!isInsideServiceZone(payload.deliveryLat!, payload.deliveryLng!)) {
      throw new Error(`Delivery address is outside our ${ZONE_RADIUS_KM} km service zone.`);
    }

    let authoritativeDistKm: number;
    if (hasStoreCoords) {
      authoritativeDistKm = this.calculateDistance(payload.deliveryLat!, payload.deliveryLng!, storeLat!, storeLng!);
      if (authoritativeDistKm > ZONE_RADIUS_KM) {
        throw new Error(`Selected store only delivers within ${ZONE_RADIUS_KM} km of the store.`);
      }
    } else if (typeof payload.distanceKm === 'number' && Number.isFinite(payload.distanceKm) && payload.distanceKm >= 0 && payload.distanceKm <= ZONE_RADIUS_KM) {
      authoritativeDistKm = Number(payload.distanceKm.toFixed(2));
    } else {
      throw new Error('Unable to verify delivery distance within our service zone.');
    }

    const liveFeeConfig = await this.fetchDeliveryFeeConfig(payload.domain, true);
    const feeInfo = this.calculateDeliveryFee(authoritativeDistKm, liveFeeConfig);
    const authoritativeDeliveryFee = feeInfo.deliveryFee;
    const authoritativeGst = feeInfo.gstAmount;

    let authoritativeDiscount = 0;
    let verifiedCoupon: Coupon | null = null;
    if (payload.appliedCouponCode || payload.appliedCouponId) {
      let lookupCode = payload.appliedCouponCode?.trim().toUpperCase();
      if (!lookupCode && payload.appliedCouponId) {
        const { data: promoRow } = await supabase
          .from('promotions')
          .select('title, subtitle, description')
          .eq('id', payload.appliedCouponId)
          .eq('is_active', true)
          .maybeSingle();
        if (promoRow) {
          lookupCode = (
            promoRow.title?.match(/\[CODE:\s*([A-Z0-9_-]+)\]/i)?.[1] ||
            promoRow.subtitle?.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
            promoRow.description?.match(/(?:USE|CODE)\s*:\s*([A-Z0-9_-]+)/i)?.[1] ||
            promoRow.title ||
            ''
          ).trim().toUpperCase();
        }
      }
      if (!lookupCode) {
        throw new Error('Applied coupon could not be verified. Please remove it and try again.');
      }
      const couponCheck = await this.validateCoupon(lookupCode, storeId, authoritativeSubtotal, effectiveUserId);
      if (!couponCheck.valid || !couponCheck.coupon || couponCheck.discount === undefined) {
        throw new Error(couponCheck.message || 'Applied coupon is invalid or expired.');
      }
      verifiedCoupon = couponCheck.coupon;
      authoritativeDiscount = Number(Math.min(couponCheck.discount, authoritativeSubtotal).toFixed(2));
    }

    const discountedSubtotal = Math.max(0, authoritativeSubtotal - authoritativeDiscount);
    const authoritativeTotal = Number((discountedSubtotal + authoritativeDeliveryFee + authoritativeGst).toFixed(2));

    // Note on Inventory Architecture:
    // In the existing PostgreSQL production schema, catalog_items contains only
    // boolean availability (is_available). There is no product_variants table or
    // numeric stock count column in the database. Client-submitted variant fields
    // are not treated as authoritative live inventory. Numeric stock enforcement
    // is not supported by the existing schema; the authoritative database-backed
    // source of truth enforced here is strictly catalog_items.is_available.

    // 3. Client-side Idempotency pre-check
    const { data: existingOrder } = await supabase
      .from('orders')
      .select('*')
      .eq('user_id', effectiveUserId)
      .eq('payment_ref', paymentRef)
      .maybeSingle();

    if (existingOrder?.id) {
      const recovered = {
        ...existingOrder,
        store_name: storeName,
        discount: existingOrder.offer_discount ?? 0,
      } as Order;
      this.saveActiveOrderLocal(recovered);
      return recovered;
    }

    // 4. Strictly validate columns against public.orders schema (matching Android CatalogService.placeOrder)
    const insertRecord = {
      user_id: effectiveUserId,
      store_id: storeId,
      store_type: payload.domain,
      items: formattedItems,
      subtotal: Number(authoritativeSubtotal.toFixed(2)),
      delivery_fee: Number(authoritativeDeliveryFee.toFixed(2)),
      gst: authoritativeGst,
      total: authoritativeTotal,
      status: (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending') as OrderStatus,
      delivery_address: payload.deliveryAddress,
      delivery_lat: payload.deliveryLat != null ? Number(payload.deliveryLat) : null,
      delivery_lng: payload.deliveryLng != null ? Number(payload.deliveryLng) : null,
      store_lat: payload.storeLat != null ? Number(payload.storeLat) : null,
      store_lng: payload.storeLng != null ? Number(payload.storeLng) : null,
      customer_name: payload.customerName || 'Customer',
      customer_phone: payload.customerPhone.replace(/\D/g, ''),
      base_fee: Number(liveFeeConfig.base_fee ?? authoritativeDeliveryFee),
      delivery_fee_per_km: Number(liveFeeConfig.fee_per_km ?? 14),
      distance_km: Number(authoritativeDistKm.toFixed(2)),
      payment_method: (payload.paymentMethod === 'cod' ? 'cod' : 'upi') as 'cod' | 'upi',
      payment_status: 'pending' as 'pending' | 'paid', // MUST be pending at creation time
      payment_ref: paymentRef,
      notes: payload.deliveryNotes?.trim() || null,
    };

    const { data, error } = await supabase
      .from('orders')
      .insert([insertRecord])
      .select('*')
      .single();

    if (error) {
      // Concurrency & Idempotency: Gracefully recover order if unique constraint uq_orders_user_payment_ref hit (23505)
      if ((error as any).code === '23505') {
        const { data: recoveredOrder } = await supabase
          .from('orders')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('payment_ref', paymentRef)
          .maybeSingle();

        if (recoveredOrder?.id) {
          const recovered = {
            ...recoveredOrder,
            store_name: storeName,
            discount: recoveredOrder.offer_discount ?? 0,
          } as Order;
          this.saveActiveOrderLocal(recovered);
          return recovered;
        }
      }
      console.warn('[CatalogService] Order insertion error:', error);
      throw new Error('We were unable to place your order right now. Please try again.');
    }

    if (!data) {
      throw new Error('We were unable to place your order right now. Please try again.');
    }

    // Record coupon redemption if verified coupon was applied (idempotent)
    if (verifiedCoupon && authoritativeDiscount > 0) {
      const { error: redemptionError } = await supabase
        .from('coupon_redemptions')
        .upsert([{
          coupon_id: verifiedCoupon.id,
          user_id: effectiveUserId,
          order_id: data.id,
          discount_applied: authoritativeDiscount,
        }], { onConflict: 'order_id,coupon_id', ignoreDuplicates: true });

      if (redemptionError && (redemptionError as any).code !== 'PGRST205') {
        console.warn('[CatalogService] Coupon redemption tracking notice:', redemptionError.message);
      }
    }

    const confirmedOrder: Order = {
      ...(data as any),
      store_name: storeName,
      discount: data.offer_discount ?? authoritativeDiscount,
    };
    this.saveActiveOrderLocal(confirmedOrder);
    return confirmedOrder;
  },

  /**
   * Authoritative Multi-Store Delivery Checkout (1 to 3 stores in a single pooled route).
   * - Single store delegates cleanly to placeOrder() (zero regression).
   * - Multi-store invokes atomic `checkout_multi_store_order` RPC (creates 1 order_batches + k child orders),
   *   with resilient direct fallback creating k linked child orders (pooled fee on Stop 1, ₹0 fee on Stop 2/3)
   *   so Vendor Portal and QPartner work seamlessly immediately!
   */
  async placeMultiStoreOrder(payload: {
    userId: string;
    storeGroups: Array<{
      store: CartStoreInfo;
      items: CartItem[];
    }>;
    deliveryAddress: string;
    deliveryAddressId?: string;
    deliveryLat?: number;
    deliveryLng?: number;
    customerName: string;
    customerPhone: string;
    deliveryNotes?: string;
    paymentMethod: 'cod' | 'upi';
    appliedCouponId?: string;
    appliedCouponCode?: string;
    appliedCouponStoreId?: string | null;
    paymentRef?: string;
  }): Promise<Order> {
    if (!payload.storeGroups || payload.storeGroups.length === 0) {
      throw new Error('Your cart is empty. Please add items to place an order.');
    }

    // Single-store path: delegate directly to existing authoritative placeOrder()
    if (payload.storeGroups.length === 1) {
      const single = payload.storeGroups[0];
      const sub = single.items.reduce((acc, ci) => acc + ci.item.price * ci.quantity, 0);
      return this.placeOrder({
        userId: payload.userId,
        domain: single.store.domain,
        storeId: single.store.id,
        storeName: single.store.name,
        items: single.items,
        subtotal: sub,
        deliveryFee: 0,
        gst: 0,
        discount: 0,
        total: sub,
        deliveryAddress: payload.deliveryAddress,
        deliveryAddressId: payload.deliveryAddressId,
        deliveryLat: payload.deliveryLat,
        deliveryLng: payload.deliveryLng,
        storeLat: single.store.latitude,
        storeLng: single.store.longitude,
        customerName: payload.customerName,
        customerPhone: payload.customerPhone,
        deliveryNotes: payload.deliveryNotes,
        paymentMethod: payload.paymentMethod,
        appliedCouponId: payload.appliedCouponId,
        appliedCouponCode: payload.appliedCouponCode,
        idempotencyKey: payload.paymentRef,
      });
    }

    const effectiveUserId = await resolveAuthUserId(payload.userId);
    if (!effectiveUserId) {
      throw new Error('Please sign in to place your order.');
    }

    if (
      typeof payload.deliveryLat !== 'number' ||
      typeof payload.deliveryLng !== 'number' ||
      !Number.isFinite(payload.deliveryLat) ||
      !Number.isFinite(payload.deliveryLng)
    ) {
      throw new Error('Valid delivery coordinates are required to place an order.');
    }
    if (!isInsideServiceZone(payload.deliveryLat, payload.deliveryLng)) {
      throw new Error(`Delivery address is outside our ${ZONE_RADIUS_KM} km service zone.`);
    }

    const liveFeeConfig = await this.fetchDeliveryFeeConfig('food', true);
    const maxStores = Number(liveFeeConfig.max_stores_per_order ?? DEFAULT_MULTI_STORE_CONFIG.max_stores_per_order);
    const maxInterKm = Number(liveFeeConfig.max_inter_store_km ?? DEFAULT_MULTI_STORE_CONFIG.max_inter_store_km);
    const minExtraSub = Number(
      liveFeeConfig.min_extra_store_subtotal ?? DEFAULT_MULTI_STORE_CONFIG.min_extra_store_subtotal
    );

    if (payload.storeGroups.length > maxStores) {
      throw new Error(`Maximum ${maxStores} stores are allowed in a single delivery.`);
    }

    // Validate live stores & catalog items from DB
    const storeIds = payload.storeGroups.map((g) => g.store.id);
    const allItemIds = payload.storeGroups.flatMap((g) => g.items.map((ci) => ci.item.id));

    const [{ data: liveStoresData, error: storesErr }, { data: liveItemsData, error: itemsErr }] = await Promise.all([
      supabase.from('stores').select('id, name, store_type, address, latitude, longitude, is_active').in('id', storeIds),
      supabase.from('catalog_items').select('id, name, price, selling_price, store_id, is_available, is_veg, image_url').in('id', allItemIds),
    ]);

    if (storesErr || !liveStoresData || liveStoresData.length !== storeIds.length) {
      throw new Error('One or more stores in your cart are currently unavailable.');
    }
    if (itemsErr || !liveItemsData) {
      throw new Error('Unable to verify item availability. Please try again.');
    }

    const liveStoreMap = new Map(liveStoresData.map((s: any) => [s.id, s]));
    const liveItemMap = new Map(liveItemsData.map((i: any) => [i.id, i]));

    const validatedStores: CartStoreInfo[] = [];
    const validatedStops: Array<{
      store: CartStoreInfo;
      subtotal: number;
      formattedItems: Array<{ id: string; name: string; quantity: number; price: number; isVeg: boolean; image_url?: string }>;
    }> = [];

    for (let idx = 0; idx < payload.storeGroups.length; idx++) {
      const grp = payload.storeGroups[idx];
      const dbStore: any = liveStoreMap.get(grp.store.id);
      if (!dbStore || dbStore.is_active === false) {
        throw new Error(`"${grp.store.name}" is currently closed.`);
      }

      const resolvedStore: CartStoreInfo = {
        id: dbStore.id,
        name: dbStore.name,
        domain: dbStore.store_type === 'grocery' ? 'grocery' : 'food',
        latitude: dbStore.latitude != null ? Number(dbStore.latitude) : grp.store.latitude,
        longitude: dbStore.longitude != null ? Number(dbStore.longitude) : grp.store.longitude,
        address: dbStore.address || grp.store.address,
      };

      if (validatedStores.length > 0) {
        const pairDist = getMaxInterStoreDistanceKm(validatedStores, resolvedStore);
        if (pairDist > maxInterKm) {
          throw new Error(`"${resolvedStore.name}" is ${pairDist} km away from your other cart store(s) (max ${maxInterKm} km allowed).`);
        }
      }

      let stopSub = 0;
      const formattedItems = grp.items.map((ci) => {
        const dbItem: any = liveItemMap.get(ci.item.id);
        if (!dbItem || dbItem.store_id !== dbStore.id) {
          throw new Error(`"${ci.item.name}" is no longer available in ${dbStore.name}.`);
        }
        if (dbItem.is_available === false) {
          throw new Error(`"${dbItem.name}" is currently out of stock.`);
        }
        const unitPrice = dbItem.selling_price != null ? Number(dbItem.selling_price) : Number(dbItem.price);
        stopSub += unitPrice * ci.quantity;
        return {
          id: dbItem.id,
          name: dbItem.name,
          quantity: ci.quantity,
          price: unitPrice,
          isVeg: dbItem.is_veg !== false,
          image_url: dbItem.image_url || ci.item.imageUrl,
        };
      });
      stopSub = Number(stopSub.toFixed(2));

      if (idx > 0 && stopSub < minExtraSub) {
        throw new Error(`Add at least ₹${minExtraSub} from ${dbStore.name} for multi-store delivery.`);
      }

      validatedStores.push(resolvedStore);
      validatedStops.push({ store: resolvedStore, subtotal: stopSub, formattedItems });
    }

    const totalSubtotal = Number(validatedStops.reduce((acc, s) => acc + s.subtotal, 0).toFixed(2));
    const breakdown = calculateMultiStoreDeliveryFee(
      validatedStores,
      payload.deliveryLat,
      payload.deliveryLng,
      liveFeeConfig
    );

    // Authoritatively validate coupon (store-isolated when store-specific)
    let authoritativeDiscount = 0;
    let verifiedCoupon: Coupon | null = null;
    if (payload.appliedCouponCode) {
      const targetSub = payload.appliedCouponStoreId
        ? validatedStops.find((s) => s.store.id === payload.appliedCouponStoreId)?.subtotal || 0
        : totalSubtotal;
      const check = await this.validateCoupon(
        payload.appliedCouponCode,
        payload.appliedCouponStoreId || undefined,
        targetSub,
        effectiveUserId
      );
      if (!check.valid || !check.coupon || check.discount === undefined) {
        throw new Error(check.message || 'Applied coupon is invalid or expired.');
      }
      verifiedCoupon = check.coupon;
      authoritativeDiscount = Number(Math.min(check.discount, targetSub).toFixed(2));
    }

    const paymentRef =
      payload.paymentRef ||
      `qmb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // 1. Try authoritative PostgreSQL atomic RPC `checkout_multi_store_order`
    try {
      const rpcStops = validatedStops.map((s) => ({
        store_id: s.store.id,
        items: s.formattedItems,
      }));
      const { data: rpcData, error: rpcError } = await supabase.rpc('checkout_multi_store_order', {
        p_stops: rpcStops,
        p_delivery_address: payload.deliveryAddress,
        p_delivery_lat: payload.deliveryLat,
        p_delivery_lng: payload.deliveryLng,
        p_customer_name: payload.customerName || 'Customer',
        p_customer_phone: payload.customerPhone.replace(/\D/g, ''),
        p_payment_method: payload.paymentMethod,
        p_payment_ref: paymentRef,
        p_notes: payload.deliveryNotes?.trim() || null,
        p_discount: authoritativeDiscount,
        p_discount_store_id: verifiedCoupon?.store_id || null,
      });

      if (!rpcError && rpcData?.success && Array.isArray(rpcData.orders) && rpcData.orders.length > 0) {
        const primary = rpcData.orders[0];
        const allFormattedItems = validatedStops.flatMap((s) => s.formattedItems);
        const batchOrder: Order = {
          id: primary.id,
          batch_id: rpcData.batch_id,
          pickup_sequence_order: 1,
          is_batch_primary: true,
          batch_stops: rpcData.orders.map((o: any, i: number) => ({
            seq: o.pickup_sequence_order || i + 1,
            store_id: o.store_id,
            store_name: o.store_name,
            store_type: o.store_type,
            subtotal: Number(o.subtotal),
            order_id: o.id,
          })),
          user_id: effectiveUserId,
          store_id: primary.store_id,
          store_name: rpcData.orders.map((o: any) => o.store_name).join(' + '),
          store_type: primary.store_type || 'food',
          items: allFormattedItems,
          subtotal: Number(rpcData.subtotal),
          delivery_fee: Number(rpcData.delivery_fee),
          gst: Number(rpcData.gst || 0),
          discount: Number(rpcData.discount || 0),
          total: Number(rpcData.grand_total),
          status: (primary.status || (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending')) as OrderStatus,
          delivery_address: payload.deliveryAddress,
          delivery_lat: payload.deliveryLat,
          delivery_lng: payload.deliveryLng,
          customer_name: payload.customerName,
          customer_phone: payload.customerPhone.replace(/\D/g, ''),
          payment_method: payload.paymentMethod,
          payment_status: 'pending',
          created_at: new Date().toISOString(),
        };
        this.saveActiveOrderLocal(batchOrder);
        return batchOrder;
      }

      // Throw genuine business errors from RPC directly to user
      if (rpcError && rpcError.code !== 'PGRST202' && rpcError.code !== '42883' && !rpcError.message?.includes('Could not find the function')) {
        throw new Error(rpcError.message || 'Unable to place multi-store order.');
      }
    } catch (rpcCatch: any) {
      if (rpcCatch?.message && !rpcCatch.message.includes('Could not find the function')) {
        throw rpcCatch;
      }
    }

    // 2. Resilient fallback when `checkout_multi_store_order` migration has not yet been applied in Supabase
    const orderedStops = breakdown.orderedStops.map((st) => validatedStops.find((v) => v.store.id === st.id)!);
    const createdChildOrders: any[] = [];
    const batchTag = `BATCH:${paymentRef.slice(-8).toUpperCase()}`;

    for (let i = 0; i < orderedStops.length; i++) {
      const stop = orderedStops[i];
      const isPrimary = i === 0;
      const stopFee = isPrimary ? breakdown.deliveryFee : 0;
      const stopGst = isPrimary ? breakdown.gstAmount : 0;
      const stopDiscount =
        verifiedCoupon?.store_id
          ? verifiedCoupon.store_id === stop.store.id
            ? authoritativeDiscount
            : 0
          : isPrimary
            ? authoritativeDiscount
            : 0;
      const stopTotal = Number((Math.max(0, stop.subtotal - stopDiscount) + stopFee + stopGst).toFixed(2));
      const stopTag = `[Multi-Store Stop ${i + 1}/${orderedStops.length} · ${batchTag}]`;

      const { data: childData, error: childErr } = await supabase
        .from('orders')
        .insert([
          {
            user_id: effectiveUserId,
            store_id: stop.store.id,
            store_type: stop.store.domain,
            items: stop.formattedItems,
            subtotal: stop.subtotal,
            delivery_fee: stopFee,
            gst: stopGst,
            total: stopTotal,
            status: (payload.paymentMethod === 'cod' ? 'confirmed' : 'pending') as OrderStatus,
            delivery_address: payload.deliveryAddress,
            delivery_lat: payload.deliveryLat,
            delivery_lng: payload.deliveryLng,
            store_lat: stop.store.latitude ?? null,
            store_lng: stop.store.longitude ?? null,
            customer_name: payload.customerName || 'Customer',
            customer_phone: payload.customerPhone.replace(/\D/g, ''),
            base_fee: isPrimary ? breakdown.totalBaseFee : 0,
            delivery_fee_per_km: breakdown.perKmRate,
            distance_km: isPrimary ? breakdown.optimalRouteKm : breakdown.legDistancesKm[i] || 1.0,
            payment_method: payload.paymentMethod,
            payment_status: 'pending',
            payment_ref: `${paymentRef}_s${i + 1}`,
            notes: payload.deliveryNotes?.trim() ? `${payload.deliveryNotes.trim()} ${stopTag}` : stopTag,
          },
        ])
        .select('*')
        .single();

      if (childErr || !childData) {
        throw new Error('We were unable to place your multi-store order right now. Please try again.');
      }
      createdChildOrders.push({ ...childData, store_name: stop.store.name });
    }

    const grandTotal = Number(
      (Math.max(0, totalSubtotal - authoritativeDiscount) + breakdown.deliveryFee + breakdown.gstAmount).toFixed(2)
    );
    const primaryOrder: Order = {
      ...(createdChildOrders[0] as any),
      store_name: orderedStops.map((s) => s.store.name).join(' + '),
      items: orderedStops.flatMap((s) => s.formattedItems),
      subtotal: totalSubtotal,
      delivery_fee: breakdown.deliveryFee,
      gst: breakdown.gstAmount,
      discount: authoritativeDiscount,
      total: grandTotal,
      batch_stops: createdChildOrders.map((o, idx) => ({
        seq: idx + 1,
        store_id: o.store_id,
        store_name: o.store_name,
        store_type: o.store_type,
        subtotal: Number(o.subtotal),
        order_id: o.id,
      })),
    };

    this.saveActiveOrderLocal(primaryOrder);
    return primaryOrder;
  },

  saveActiveOrderLocal(order: Order) {
    localStorage.setItem('quickora_active_order', JSON.stringify(order));
  },

  getActiveOrderLocal(): Order | null {
    const raw = localStorage.getItem('quickora_active_order');
    if (!raw) return null;
    try {
      const order = JSON.parse(raw);
      if (order.status === 'delivered' || order.status === 'cancelled') return null;
      return order;
    } catch {
      return null;
    }
  },

  clearActiveOrderLocal() {
    localStorage.removeItem('quickora_active_order');
  },

  async getUserOrders(userId: string, limit = 50): Promise<Order[]> {
    try {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && data) {
        const now = Date.now();
        const ONE_DAY = 24 * 60 * 60 * 1000;
        const processed = [...data] as Order[];

        for (let i = 0; i < processed.length; i++) {
          const ord = processed[i];
          // Only unattended 'pending' orders older than 24h may be auto-cancelled.
          // Orders that are accepted ('confirmed'), in kitchen ('preparing'),
          // dispatched ('out_for_delivery'), or 'delivered' are strictly protected.
          if (ord.status === 'pending') {
            const orderTime = new Date(ord.created_at).getTime();
            if (now - orderTime > ONE_DAY) {
              const autoCancelNote = 'Cancel Reason: Auto-cancelled due to inactivity';
              const updatedNotes = ord.notes ? `${ord.notes} | ${autoCancelNote}` : autoCancelNote;
              processed[i] = {
                ...ord,
                status: 'cancelled',
                cancel_reason: 'Auto-cancelled due to inactivity',
                notes: updatedNotes,
              };

              supabase
                .from('orders')
                .update({ status: 'cancelled', notes: updatedNotes, updated_at: new Date().toISOString() })
                .eq('id', ord.id)
                .eq('user_id', userId)
                .eq('status', 'pending')
                .then(({ error: autoErr }) => {
                  if (autoErr) console.warn('[CatalogService] Auto-cancel update notice:', autoErr.message);
                });
            }
          }
        }

        return processed;
      }
    } catch {
      // ignore
    }

    const active = this.getActiveOrderLocal();
    if (active && active.user_id === userId) return [active];
    return [];
  },

  async cancelOrder(
    orderId: string,
    reason: string | null,
    _isPaid?: boolean
  ): Promise<{ success: boolean; refundInitiated?: boolean; error?: string }> {
    try {
      const currentUserId = await resolveAuthUserId();
      if (!currentUserId) {
        return { success: false, error: 'Authentication required to cancel an order.' };
      }

      const cancelNote = reason ? `Cancel Reason: ${reason}` : 'Cancel Reason: Cancelled by customer';
      const { data: current, error: fetchErr } = await supabase
        .from('orders')
        .select('notes, status, payment_status')
        .eq('id', orderId)
        .eq('user_id', currentUserId)
        .maybeSingle();

      if (fetchErr || !current) {
        return { success: false, error: 'Order not found or you do not have permission to cancel it.' };
      }

      if (!['pending', 'confirmed'].includes(current.status)) {
        return { success: false, error: 'Cannot cancel an order that is already in preparation or out for delivery.' };
      }

      const updatedNotes = current.notes ? `${current.notes} | ${cancelNote}` : cancelNote;
      const { data: updatedRows, error } = await supabase
        .from('orders')
        .update({
          status: 'cancelled',
          notes: updatedNotes,
          updated_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .eq('user_id', currentUserId)
        .in('status', ['pending', 'confirmed'])
        .select('id');

      if (error) {
        if (import.meta.env.DEV) console.warn('[CatalogService] cancelOrder error:', error.message);
        return { success: false, error: 'Failed to cancel order. Please try again.' };
      }
      if (!updatedRows || updatedRows.length === 0) {
        return { success: false, error: 'Cannot cancel an order that is already in preparation or out for delivery.' };
      }

      // Authoritative DB check for payment_status before triggering server-side refund
      const isActuallyPaid = current.payment_status === 'paid';
      let refundInitiated = false;
      if (isActuallyPaid) {
        try {
          const { data: refundRes } = await supabase.functions.invoke('refund-order', {
            body: { orderId, reason },
          });
          if (refundRes && !refundRes.error) {
            refundInitiated = true;
          }
        } catch (rErr) {
          console.warn('[CatalogService] Refund function invocation notice:', rErr);
        }
      }

      return { success: true, refundInitiated };
    } catch (e: any) {
      if (import.meta.env.DEV) console.warn('[CatalogService] cancelOrder exception:', e?.message);
      return { success: false, error: 'Failed to cancel order. Please try again.' };
    }
  },

  async submitOrderReview(input: OrderReviewInput): Promise<boolean> {
    try {
      // In the database schema, store reviews are stored in public.store_reviews
      const rating = Math.min(5, Math.max(1, Math.round(input.restaurant_rating || input.food_rating || 5)));
      const { error } = await supabase
        .from('store_reviews')
        .insert([{
          store_id: input.store_id,
          user_id: input.user_id,
          rating,
          comment: input.feedback?.trim() || null,
        }]);

      if (error) {
        console.warn('[CatalogService] submitOrderReview error:', error.message);
        throw error;
      }
      return true;
    } catch (e) {
      console.warn('[CatalogService] submitOrderReview unexpected exception:', e);
      return false;
    }
  },
};

export const SAMPLE_FOOD_ITEMS: CatalogItem[] = SAMPLE_CATALOG_ITEMS.filter(i => !i.unit);
export const SAMPLE_GROCERY_ITEMS: CatalogItem[] = SAMPLE_CATALOG_ITEMS.filter(i => Boolean(i.unit));
