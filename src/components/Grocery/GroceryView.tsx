import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  Grid2X2,
  Grid3X3,
  LayoutGrid,
  MapPin,
  Search,
  ShoppingBag,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCart } from '../../context/CartContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  GroceryCatalogService,
  GroceryCategoryMeta,
  GroceryLayoutMode,
  UnifiedGroceryCatalogSnapshot,
  UnifiedGroceryParentProduct,
  UnifiedGroceryProduct,
  toCartCatalogItem,
  trackAndResolveGroceryLayout,
} from '../../services/groceryCatalogService';
import { DomainType, Store } from '../../types';
import { GROCERY_DEFAULT_LOCATION } from '../../constants/hubs';
import { GroceryProductCard } from './GroceryProductCard';
import { GroceryVariantSheet } from './GroceryVariantSheet';
import './GroceryView.css';

interface GroceryViewProps {
  onBack?: () => void;
  onSelectStore?: (store: Store) => void;
  setDomain?: (domain: DomainType) => void;
  openAuthModal?: () => void;
  openNotifications?: () => void;
  openProfile?: () => void;
  initialSearchQuery?: string;
}

interface CuratedSectionDef {
  id: string;
  titleEn: string;
  titleTa: string;
  catSlug?: string;
  items: UnifiedGroceryParentProduct[];
}

const INITIAL_PAGE_SIZE = 30;
const PAGE_INCREMENT = 30;

export const GroceryView: React.FC<GroceryViewProps> = ({
  onBack,
  initialSearchQuery = '',
}) => {
  const { user } = useAuth();
  const { lang } = useLanguage();
  const {
    items: cartItems,
    totalItems,
    subtotal,
    total,
    addItem,
    updateQuantity,
    deliveryLocation,
    setIsOpen,
  } = useCart();

  const [snapshot, setSnapshot] = useState<UnifiedGroceryCatalogSnapshot | null>(() =>
    GroceryCatalogService.getCachedSnapshot()
  );
  const [loading, setLoading] = useState<boolean>(
    () => !GroceryCatalogService.getCachedSnapshot()
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [layoutMode, setLayoutMode] = useState<GroceryLayoutMode>('all_products');
  const [selectedCatSlug, setSelectedCatSlug] = useState<string | null>(null);
  const [selectedSubcat, setSelectedSubcat] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [mobileCols, setMobileCols] = useState<2 | 3>(2);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_PAGE_SIZE);
  const [activeVariantParent, setActiveVariantParent] = useState<UnifiedGroceryParentProduct | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSearchQuery(initialSearchQuery || '');
  }, [initialSearchQuery]);

  // 1. Track visit count -> auto-select 1st Visit (All Products), 2nd Visit (Categories), 3rd+ (Curated)
  useEffect(() => {
    let active = true;
    trackAndResolveGroceryLayout(user?.id).then(({ defaultLayout }) => {
      if (!active) return;
      // When coming in with a specific search query from Home, go straight to searchable grid
      if (initialSearchQuery.trim()) {
        setLayoutMode('all_products');
      } else {
        setLayoutMode(defaultLayout);
      }
    });
    return () => {
      active = false;
    };
  }, [user?.id, initialSearchQuery]);

  // 2. Load unified catalog (1,616+ Puliyampatti products merged with live store offers)
  const loadCatalog = async (force = false) => {
    try {
      setErrorMsg(null);
      if (!snapshot) setLoading(true);
      const res = await GroceryCatalogService.fetchUnifiedCatalog(
        force,
        deliveryLocation?.lat || 11.353,
        deliveryLocation?.lng || 77.161
      );
      setSnapshot(res);
    } catch (e: any) {
      setErrorMsg(e?.message || 'Unable to load groceries. Please retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cart quantities indexed by catalog item id
  const cartQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const ci of cartItems) {
      map.set(ci.item.id, (map.get(ci.item.id) || 0) + ci.quantity);
    }
    return map;
  }, [cartItems]);

  const categories = useMemo(() => snapshot?.categories || [], [snapshot]);
  const parentProducts = useMemo(() => snapshot?.parentProducts || [], [snapshot]);

  // Reset pagination & scroll smoothly to top when typing a search query
  useEffect(() => {
    setVisibleLimit(INITIAL_PAGE_SIZE);
    if (searchQuery.trim() && typeof window !== 'undefined' && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [layoutMode, selectedCatSlug, selectedSubcat, searchQuery]);

  // Infinite scroll sentinel
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleLimit((prev) => prev + PAGE_INCREMENT);
        }
      },
      { rootMargin: '220px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [layoutMode, selectedCatSlug, selectedSubcat, searchQuery, parentProducts.length]);

  const handleAdd = (p: UnifiedGroceryProduct) => {
    addItem(
      toCartCatalogItem(p),
      'Grocery Store',
      'grocery',
      p.fulfillingStoreDetails || undefined,
      1
    );
  };

  const handleUpdateQty = (p: UnifiedGroceryProduct, delta: number) => {
    updateQuantity(p.id, delta);
  };

  const activeCategoryObj: GroceryCategoryMeta | undefined = useMemo(
    () => categories.find((c) => c.slug === selectedCatSlug),
    [categories, selectedCatSlug]
  );

  // Filtered parent product list (1 card per parent product; variants open via bottom sheet)
  const filteredParents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return parentProducts.filter((pp) => {
      const def = pp.defaultVariant;
      if (selectedCatSlug && def.categorySlug !== selectedCatSlug) return false;
      if (selectedSubcat && def.subcategory !== selectedSubcat) return false;
      if (!q) return true;
      return (
        def.name.toLowerCase().includes(q) ||
        def.nameTa.toLowerCase().includes(q) ||
        def.brand.toLowerCase().includes(q) ||
        def.subcategory.toLowerCase().includes(q) ||
        def.categoryName.toLowerCase().includes(q) ||
        pp.variants.some((v) => v.unit.toLowerCase().includes(q))
      );
    });
  }, [parentProducts, selectedCatSlug, selectedSubcat, searchQuery]);

  const visibleParents = useMemo(
    () => filteredParents.slice(0, visibleLimit),
    [filteredParents, visibleLimit]
  );

  // Curated Sections (Daily Essentials, Top Selling, Pooja, Vegetables, Fruits, etc.)
  const curatedSections: CuratedSectionDef[] = useMemo(() => {
    if (parentProducts.length === 0) return [];
    const pickBest = (list: UnifiedGroceryParentProduct[], max = 14) => list.slice(0, max);

    const dailyEssentials = [...parentProducts]
      .sort((a, b) => {
        const da = a.defaultVariant;
        const db = b.defaultVariant;
        if (da.orderCount7d !== db.orderCount7d) return db.orderCount7d - da.orderCount7d;
        return da.isStaple === db.isStaple ? 0 : da.isStaple ? -1 : 1;
      })
      .filter((pp) => pp.defaultVariant.isStaple || pp.defaultVariant.orderCount7d > 0);

    const topSelling = [...parentProducts].sort((a, b) => {
      const da = a.defaultVariant;
      const db = b.defaultVariant;
      if (da.orderCount30d !== db.orderCount30d) return db.orderCount30d - da.orderCount30d;
      return da.isStaple === db.isStaple ? 0 : da.isStaple ? -1 : 1;
    });

    const byCat = (slug: string) =>
      parentProducts.filter((pp) => pp.defaultVariant.categorySlug === slug);

    return [
      {
        id: 'daily-essentials',
        titleEn: 'Daily Essentials',
        titleTa: 'தினசரி அத்தியாவசியங்கள்',
        items: pickBest(dailyEssentials, 15),
      },
      {
        id: 'top-selling',
        titleEn: 'Top Selling in Puliyampatti',
        titleTa: 'புளியம்பட்டியில் அதிகம் வாங்கப்படுபவை',
        items: pickBest(topSelling, 15),
      },
      {
        id: 'pooja',
        titleEn: 'Pooja & Devotional',
        titleTa: 'பூஜை பொருட்கள்',
        catSlug: 'pooja-devotional',
        items: pickBest(byCat('pooja-devotional'), 15),
      },
      {
        id: 'vegetables',
        titleEn: 'Fresh Vegetables',
        titleTa: 'பச்சை காய்கறிகள்',
        catSlug: 'vegetables',
        items: pickBest(byCat('vegetables'), 15),
      },
      {
        id: 'fruits',
        titleEn: 'Fruits & Fresh Greens',
        titleTa: 'பழங்கள் & கீரைகள்',
        catSlug: 'fruits-greens',
        items: pickBest(byCat('fruits-greens'), 15),
      },
      {
        id: 'rice',
        titleEn: 'Rice & Dals',
        titleTa: 'அரிசி & பருப்பு வகைகள்',
        catSlug: 'rice-grains',
        items: pickBest(byCat('rice-grains'), 15),
      },
      {
        id: 'spices',
        titleEn: 'Spices & Masalas',
        titleTa: 'மசாலா & நறுமணம்',
        catSlug: 'spices-masalas',
        items: pickBest(byCat('spices-masalas'), 15),
      },
      {
        id: 'drinks-snacks',
        titleEn: 'Cool Drinks & Biscuits',
        titleTa: 'குளிர்பானம் & பிஸ்கட்',
        catSlug: 'beverages-water',
        items: pickBest([...byCat('beverages-water'), ...byCat('biscuits-bakery')], 15),
      },
    ].filter((s) => s.items.length > 0);
  }, [parentProducts]);

  const handleOpenCategoryFromGridOrCurated = (catSlug?: string) => {
    if (!catSlug) {
      setSelectedCatSlug(null);
      setSelectedSubcat(null);
      setLayoutMode('all_products');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSelectedCatSlug(catSlug);
    setSelectedSubcat(null);
    setLayoutMode('categories');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const hasActiveSearch = searchQuery.trim().length > 0;

  return (
    <div className="grocery-view-root">
      {/* Sticky Header: Back + Title + Always-Visible Layout Switcher + Search */}
      <header className="grocery-top-header">
        <div className="qg-header-inner">
          <div className="qg-top-row">
            <div className="qg-title-group">
              {onBack && (
                <button
                  type="button"
                  className="qg-back-btn"
                  aria-label="Back to home"
                  onClick={onBack}
                >
                  <ArrowLeft size={18} />
                </button>
              )}
              <div className="qg-title-stack">
                <h1 className="qg-heading">
                  {lang === 'ta' ? 'மளிகைப் பொருட்கள்' : 'Quickora Groceries'}
                </h1>
                <span className="qg-subline">
                  <MapPin size={11} color="#9E00B5" />
                  <strong>Punjai Puliyampatti</strong>
                  <span>• {parentProducts.length || 0} {lang === 'ta' ? 'பொருட்கள்' : 'products'}</span>
                </span>
              </div>
            </div>

            {/* Always-Visible Layout Switcher */}
            <nav className="qg-layout-switcher" aria-label="Grocery browsing layout">
              <button
                type="button"
                className={`qg-layout-tab ${layoutMode === 'all_products' ? 'is-active' : ''}`}
                onClick={() => setLayoutMode('all_products')}
              >
                <LayoutGrid size={12} />
                <span>{lang === 'ta' ? 'அனைத்தும்' : 'All'}</span>
              </button>
              <button
                type="button"
                className={`qg-layout-tab ${layoutMode === 'categories' ? 'is-active' : ''}`}
                onClick={() => setLayoutMode('categories')}
              >
                <Tag size={12} />
                <span>{lang === 'ta' ? 'வகைகள்' : 'Categories'}</span>
              </button>
              <button
                type="button"
                className={`qg-layout-tab ${layoutMode === 'curated' ? 'is-active' : ''}`}
                onClick={() => setLayoutMode('curated')}
              >
                <Sparkles size={12} />
                <span>{lang === 'ta' ? 'சிறப்பு' : 'Curated'}</span>
              </button>
            </nav>
          </div>

          <div className="qg-search-row">
            <div className="qg-search-box">
              <Search size={16} color="#64748B" />
              <input
                type="text"
                inputMode="search"
                className="qg-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  lang === 'ta'
                    ? 'பொன்னி அரிசி, துவரம் பருப்பு, காய்கறி தேடுக...'
                    : 'Search rice, dal, oils, veggies, pooja...'
                }
                aria-label="Search grocery products"
              />
              {hasActiveSearch && (
                <button
                  type="button"
                  className="qg-clear-search"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <button
              type="button"
              className={`qg-density-btn ${mobileCols === 3 ? 'is-3col' : ''}`}
              onClick={() => setMobileCols((prev) => (prev === 2 ? 3 : 2))}
              title="Switch 2-column / 3-column grid density"
              aria-label={mobileCols === 2 ? 'Switch to 3-column grid' : 'Switch to 2-column grid'}
            >
              {mobileCols === 2 ? <Grid2X2 size={15} /> : <Grid3X3 size={15} />}
              <span>{mobileCols}x</span>
            </button>
          </div>
        </div>
      </header>

      <div className="qg-main-wrap">
        {loading && !snapshot ? (
          <div className="qg-skeleton-grid" aria-busy="true">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="qg-skeleton-card" />
            ))}
          </div>
        ) : errorMsg ? (
          <div className="qg-empty-box">
            <strong>{lang === 'ta' ? 'பட்டியல் ஏற்ற முடியவில்லை' : 'Could not load grocery catalog'}</strong>
            <span>{errorMsg}</span>
            <button type="button" className="qg-empty-btn" onClick={() => loadCatalog(true)}>
              {lang === 'ta' ? 'மீண்டும் முயற்சிக்கவும்' : 'Retry'}
            </button>
          </div>
        ) : hasActiveSearch ? (
          /* Active Search takes precedence cleanly across any layout mode */
          <>
            <div className="qg-results-meta">
              <span>
                {filteredParents.length} {lang === 'ta' ? 'பொருட்கள்' : 'products matching'} &ldquo;{searchQuery}&rdquo;
              </span>
              {selectedCatSlug && (
                <button
                  type="button"
                  className="qg-all-cats-back"
                  onClick={() => {
                    setSelectedCatSlug(null);
                    setSelectedSubcat(null);
                  }}
                >
                  All categories
                </button>
              )}
            </div>

            {visibleParents.length === 0 ? (
              <div className="qg-empty-box">
                <strong>{lang === 'ta' ? 'பொருட்கள் எதுவும் கிடைக்கவில்லை' : 'No matching grocery items'}</strong>
                <span>Try English or Tamil keywords like &ldquo;Ponni&rdquo;, &ldquo;Dal&rdquo;, &ldquo;Aachi&rdquo;, or &ldquo;Camphor&rdquo;.</span>
                <button
                  type="button"
                  className="qg-empty-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCatSlug(null);
                    setSelectedSubcat(null);
                  }}
                >
                  Reset search
                </button>
              </div>
            ) : (
              <>
                <div className={`qg-product-grid ${mobileCols === 3 ? 'cols-3' : ''}`}>
                  {visibleParents.map((pp) => (
                    <GroceryProductCard
                      key={pp.parentGroupKey}
                      product={pp.defaultVariant}
                      parent={pp}
                      lang={lang}
                      compact={mobileCols === 3}
                      quantityInCart={cartQtyMap.get(pp.defaultVariant.id) || 0}
                      cartQtyMap={cartQtyMap}
                      onAdd={handleAdd}
                      onUpdateQty={handleUpdateQty}
                      onOpenVariants={setActiveVariantParent}
                    />
                  ))}
                </div>
                {visibleParents.length < filteredParents.length && (
                  <div ref={sentinelRef} className="qg-load-sentinel">
                    <button
                      type="button"
                      className="qg-load-more-btn"
                      onClick={() => setVisibleLimit((prev) => prev + PAGE_INCREMENT)}
                    >
                      Load more ({filteredParents.length - visibleParents.length} left)
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        ) : layoutMode === 'all_products' ? (
          /* ── LAYOUT 1: All Products Infinite Scroll Grid ── */
          <>
            <div className="qg-pills-scroller" role="tablist" aria-label="Categories">
              <button
                type="button"
                className={`qg-pill ${selectedCatSlug === null ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedCatSlug(null);
                  setSelectedSubcat(null);
                }}
              >
                <span>✨ {lang === 'ta' ? 'அனைத்தும்' : 'All'}</span>
                <span>({parentProducts.length})</span>
              </button>
              {categories.map((c) => (
                <button
                  key={c.slug}
                  type="button"
                  className={`qg-pill ${selectedCatSlug === c.slug ? 'is-active' : ''}`}
                  onClick={() => {
                    setSelectedCatSlug(c.slug);
                    setSelectedSubcat(null);
                  }}
                >
                  <span>{c.icon}</span>
                  <span>{lang === 'ta' ? c.nameTa : c.name}</span>
                </button>
              ))}
            </div>

            {activeCategoryObj && activeCategoryObj.subcategories.length > 1 && (
              <div className="qg-pills-scroller" aria-label="Subcategories">
                <button
                  type="button"
                  className={`qg-sub-pill ${selectedSubcat === null ? 'is-active' : ''}`}
                  onClick={() => setSelectedSubcat(null)}
                >
                  All {activeCategoryObj.name}
                </button>
                {activeCategoryObj.subcategories.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    className={`qg-sub-pill ${selectedSubcat === sub ? 'is-active' : ''}`}
                    onClick={() => setSelectedSubcat(sub === selectedSubcat ? null : sub)}
                  >
                    {sub}
                  </button>
                ))}
              </div>
            )}

            <div className="qg-results-meta">
              <span>
                Showing {visibleParents.length} of {filteredParents.length} products
              </span>
              <span>
                {snapshot && snapshot.activeStoreCount > 0
                  ? `${snapshot.activeStoreCount} active hub${snapshot.activeStoreCount > 1 ? 's' : ''} ready`
                  : 'Best local price matched automatically'}
              </span>
            </div>

            <div className={`qg-product-grid ${mobileCols === 3 ? 'cols-3' : ''}`}>
              {visibleParents.map((pp) => (
                <GroceryProductCard
                  key={pp.parentGroupKey}
                  product={pp.defaultVariant}
                  parent={pp}
                  lang={lang}
                  compact={mobileCols === 3}
                  quantityInCart={cartQtyMap.get(pp.defaultVariant.id) || 0}
                  cartQtyMap={cartQtyMap}
                  onAdd={handleAdd}
                  onUpdateQty={handleUpdateQty}
                  onOpenVariants={setActiveVariantParent}
                />
              ))}
            </div>

            {visibleParents.length < filteredParents.length && (
              <div ref={sentinelRef} className="qg-load-sentinel">
                <button
                  type="button"
                  className="qg-load-more-btn"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_INCREMENT)}
                >
                  Show more groceries ({filteredParents.length - visibleParents.length} more)
                </button>
              </div>
            )}
          </>
        ) : layoutMode === 'categories' ? (
          /* ── LAYOUT 2: Category Grid First -> Left Rail Split View ── */
          selectedCatSlug === null ? (
            <section className="qg-cat-grid-intro" aria-label="Grocery Categories">
              <div className="qg-section-heading-row">
                <h2 className="qg-section-title">
                  {lang === 'ta' ? 'பொருள் பிரிவுகள்' : 'Shop by Category'}
                </h2>
                <span className="qg-results-meta" style={{ padding: 0 }}>
                  {categories.length} aisles
                </span>
              </div>

              <div className="qg-cat-grid">
                {categories.map((c) => (
                  <button
                    key={c.slug}
                    type="button"
                    className="qg-cat-tile"
                    onClick={() => {
                      setSelectedCatSlug(c.slug);
                      setSelectedSubcat(null);
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                  >
                    <div className="qg-cat-thumb-wrap">
                      <img src={c.img} alt={c.name} loading="lazy" />
                    </div>
                    <span className="qg-cat-tile-name">
                      {lang === 'ta' ? c.nameTa : c.name}
                    </span>
                    <span className="qg-cat-tile-count">{c.count} items</span>
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section className="qg-split-layout" aria-label="Category Split View">
              <aside className="qg-left-rail" aria-label="Category Rail">
                {categories.map((c) => (
                  <button
                    key={c.slug}
                    type="button"
                    className={`qg-rail-item ${selectedCatSlug === c.slug ? 'is-active' : ''}`}
                    onClick={() => {
                      setSelectedCatSlug(c.slug);
                      setSelectedSubcat(null);
                    }}
                  >
                    <img className="qg-rail-img" src={c.img} alt="" loading="lazy" />
                    <span>{lang === 'ta' ? c.nameTa.split('&')[0].trim() : c.name}</span>
                  </button>
                ))}
              </aside>

              <div className="qg-split-right">
                <div className="qg-split-head">
                  <button
                    type="button"
                    className="qg-all-cats-back"
                    onClick={() => {
                      setSelectedCatSlug(null);
                      setSelectedSubcat(null);
                    }}
                  >
                    <ChevronLeft size={14} />
                    <span>{lang === 'ta' ? 'அனைத்து பிரிவுகள்' : 'All Categories'}</span>
                  </button>
                  <span className="qg-results-meta" style={{ padding: 0 }}>
                    {filteredParents.length} products
                  </span>
                </div>

                {activeCategoryObj && activeCategoryObj.subcategories.length > 1 && (
                  <div className="qg-pills-scroller">
                    <button
                      type="button"
                      className={`qg-sub-pill ${selectedSubcat === null ? 'is-active' : ''}`}
                      onClick={() => setSelectedSubcat(null)}
                    >
                      All
                    </button>
                    {activeCategoryObj.subcategories.map((sub) => (
                      <button
                        key={sub}
                        type="button"
                        className={`qg-sub-pill ${selectedSubcat === sub ? 'is-active' : ''}`}
                        onClick={() => setSelectedSubcat(sub === selectedSubcat ? null : sub)}
                      >
                        {sub}
                      </button>
                    ))}
                  </div>
                )}

                <div className={`qg-product-grid ${mobileCols === 3 ? 'cols-3' : ''}`}>
                  {visibleParents.map((pp) => (
                    <GroceryProductCard
                      key={pp.parentGroupKey}
                      product={pp.defaultVariant}
                      parent={pp}
                      lang={lang}
                      compact={mobileCols === 3}
                      quantityInCart={cartQtyMap.get(pp.defaultVariant.id) || 0}
                      cartQtyMap={cartQtyMap}
                      onAdd={handleAdd}
                      onUpdateQty={handleUpdateQty}
                      onOpenVariants={setActiveVariantParent}
                    />
                  ))}
                </div>

                {visibleParents.length < filteredParents.length && (
                  <div ref={sentinelRef} className="qg-load-sentinel">
                    <button
                      type="button"
                      className="qg-load-more-btn"
                      onClick={() => setVisibleLimit((prev) => prev + PAGE_INCREMENT)}
                    >
                      Load more ({filteredParents.length - visibleParents.length} more)
                    </button>
                  </div>
                )}
              </div>
            </section>
          )
        ) : (
          /* ── LAYOUT 3: Curated Horizontal Scrollers with "See all" ── */
          <div className="qg-curated-stack">
            {curatedSections.map((sec) => (
              <section key={sec.id} className="qg-curated-section">
                <div className="qg-curated-header">
                  <h2 className="qg-section-title">
                    {lang === 'ta' ? sec.titleTa : sec.titleEn}
                  </h2>
                  <button
                    type="button"
                    className="qg-see-all-btn"
                    onClick={() => handleOpenCategoryFromGridOrCurated(sec.catSlug)}
                  >
                    <span>{lang === 'ta' ? 'அனைத்தும்' : 'See all'}</span>
                    <ArrowRight size={14} />
                  </button>
                </div>

                <div className="qg-hscroll-row">
                  {sec.items.map((pp) => (
                    <GroceryProductCard
                      key={`${sec.id}_${pp.parentGroupKey}`}
                      product={pp.defaultVariant}
                      parent={pp}
                      lang={lang}
                      quantityInCart={cartQtyMap.get(pp.defaultVariant.id) || 0}
                      cartQtyMap={cartQtyMap}
                      onAdd={handleAdd}
                      onUpdateQty={handleUpdateQty}
                      onOpenVariants={setActiveVariantParent}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {totalItems > 0 && (
        <aside className="qg-floating-cart-wrap" aria-label="Cart summary">
          <div
            className="qg-floating-cart-pill"
            role="button"
            tabIndex={0}
            onClick={() => setIsOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsOpen(true);
              }
            }}
          >
            <div className="qg-floating-cart-left">
              <span className="qg-floating-cart-badge">
                {totalItems} {totalItems === 1 ? 'ITEM' : 'ITEMS'}
                {subtotal < GROCERY_DEFAULT_LOCATION.minOrder
                  ? ` · MIN ₹${GROCERY_DEFAULT_LOCATION.minOrder}`
                  : ''}
              </span>
              <span className="qg-floating-cart-total">
                ₹{Math.round(total > 0 ? total : subtotal)}
              </span>
            </div>

            <div className="qg-floating-cart-right">
              <span>{lang === 'ta' ? 'கூடையை பார்' : 'View Cart'}</span>
              <ShoppingBag size={18} />
            </div>
          </div>
        </aside>
      )}

      <GroceryVariantSheet
        parent={activeVariantParent}
        lang={lang}
        cartQtyMap={cartQtyMap}
        onClose={() => setActiveVariantParent(null)}
        onAdd={handleAdd}
        onUpdateQty={handleUpdateQty}
      />
    </div>
  );
};
