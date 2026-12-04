"use client"

import { useState, useEffect, useCallback, useRef } from 'react'
import type { Customer, Product, Profile, Role, Sale, SaleItem, SaleReturn, MetalRate, CashOperation, ShopSettings } from '@/lib/types'
import { getCashData, type CashData } from '@/app/actions/cash'
import type { SupplierDebtData } from '@/app/actions/suppliers'
import {
  getLocalDB,
  getShopRecords,
  bulkDelete,
  bulkPut,
  searchLocalProducts,
  ensureShopScope,
} from './db'
import { enqueueOutbox } from './outbox'
import { syncEngine } from '../sync/sync-engine'
import { createLocalId } from './id'
import { persistOfflineProduct } from './product-record'
import { persistOfflineSale } from './sale-record'
import { isReceiptType, type ReceiptType } from '@/lib/receipt-type'
import { toast } from 'sonner'
import type { TableName } from './schema'
import { commitUndoCache, undoRecordFingerprint, type UndoLocalBaseline } from './undo-cache'

/**
 * Server props are a useful first seed, but may be an older offline page snapshot.
 * Insert only rows whose primary key is not present locally: `bulkPut` on every app
 * start would otherwise overwrite edits, offline stock changes, and soft deletes
 * after a hard refresh.
 */
async function seedMissingLocalRows<T extends { id?: string; shop_id?: string }>(
  table: TableName,
  rows: T[],
  shopId: string,
) {
  if (!rows.length) return

  const db = await getLocalDB()
  const tx = db.transaction(table, 'readonly')
  const store = tx.objectStore(table)
  const allExisting = table === 'products'
    ? await store.getAll()
    : store.indexNames.contains('shop_id')
    ? await store.index('shop_id').getAll(shopId)
    : await store.getAll()
  await tx.done

  // Include soft-deleted rows in this key set. A stale cached server page must not
  // bring a locally deleted record back to life.
  const knownKeys = new Set<string>(
    allExisting
      .filter((row: any) => table !== 'products'
        ? (!row.shop_id || row.shop_id === shopId)
        : (row.current_location_shop_id ?? row.shop_id) === shopId)
      .map((row: any) => String(row.id ?? row.shop_id ?? ''))
      .filter(Boolean),
  )
  const missing = rows.filter((row) => {
    const key = row.id ?? row.shop_id
    return Boolean(key) && !knownKeys.has(String(key))
  })

  if (missing.length) await bulkPut(table, missing)
}

/**
 * Локальный каталог без проданных товаров: им не место в памяти кассы и склада
 * (на слабых устройствах это тысячи лишних строк). История продаж и отчёты
 * получают данные о проданном с сервера.
 */
async function readCatalogProducts(shopId: string): Promise<Product[]> {
  const db = await getLocalDB()
  const tx = db.transaction('products', 'readonly')
  const rows = await tx.objectStore('products').getAll() as Product[]
  await tx.done
  return rows.filter((product) =>
    (product.current_location_shop_id ?? product.shop_id) === shopId && product.status !== 'sold')
}

export function useLocalCrm(initialData: {
  profile: Profile
  shopId?: string | null
  businessId?: string | null
  enabled?: boolean
  products?: Product[]
  sales?: Sale[]
  returns?: SaleReturn[]
  cash?: CashData
  rates?: MetalRate[]
  clients?: Customer[]
  supplierDebts?: SupplierDebtData
  shopFrozen?: boolean
  sellerDiscountBelowVisiblePercent?: number
}) {
  const shopId = initialData.shopId || initialData.profile.shop_id || 'default_shop'
  const enabled = initialData.enabled ?? true
  const [products, setProducts] = useState<Product[]>(initialData.products || [])
  const [sales, setSales] = useState<Sale[]>(initialData.sales || [])
  const [returns, setReturns] = useState<SaleReturn[]>(initialData.returns || [])
  const [cash, setCash] = useState<CashData>(
    initialData.cash || { operations: [], presets: [] }
  )
  const [rates, setRates] = useState<MetalRate[]>(initialData.rates || [])
  const [clients, setClients] = useState<Customer[]>(initialData.clients || [])
  const [sellerDiscountBelowVisiblePercent, setSellerDiscountBelowVisiblePercent] = useState(
    initialData.sellerDiscountBelowVisiblePercent ?? 0,
  )
  const [isReady, setIsReady] = useState(!enabled)

  // 1. Initialize Sync Engine and seed initial server data if local DB is empty
  useEffect(() => {
    let mounted = true

    if (!enabled) {
      syncEngine.stop()
      setIsReady(true)
      return () => {
        mounted = false
      }
    }

    setIsReady(false)
    async function initData() {
      try {
        await getLocalDB()

        // Привязываем локальную базу к текущему магазину. Если магазин сменился,
        // все локальные данные прошлого магазина удаляются до чтения и записи —
        // так товары и чеки разных магазинов не могут смешаться.
        const shopSwitched = await ensureShopScope(shopId)
        if (shopSwitched && mounted) {
          setProducts([])
          setSales([])
          setReturns([])
          setCash({ operations: [], presets: [], ledgerBalance: initialData.cash?.ledgerBalance ?? null })
          setClients([])
          setRates([])
        }

        // Seed new server records without replacing the local source of truth.
        const ofShop = <T extends { shop_id?: string; current_location_shop_id?: string | null }>(
          rows?: T[], usePhysicalLocation = false,
        ) => (rows || []).filter((row) => usePhysicalLocation
          ? (row.current_location_shop_id ?? row.shop_id) === shopId
          : (!row.shop_id || row.shop_id === shopId))

        if (initialData.products && initialData.products.length > 0) {
          await seedMissingLocalRows('products', ofShop(initialData.products, true), shopId)
        }
        if (initialData.sales && initialData.sales.length > 0) {
          await seedMissingLocalRows('sales', ofShop(initialData.sales), shopId)
        }
        if (initialData.returns && initialData.returns.length > 0) {
          await seedMissingLocalRows('sale_returns', ofShop(initialData.returns), shopId)
        }
        if (initialData.cash?.operations && initialData.cash.operations.length > 0) {
          await seedMissingLocalRows('cash_operations', ofShop(initialData.cash.operations), shopId)
        }
        if (initialData.cash?.presets && initialData.cash.presets.length > 0) {
          await seedMissingLocalRows('cash_reason_presets', ofShop(initialData.cash.presets), shopId)
        }
        if (initialData.clients && initialData.clients.length > 0) {
          await seedMissingLocalRows('customers', ofShop(initialData.clients), shopId)
        }
        if (initialData.rates && initialData.rates.length > 0) {
          await seedMissingLocalRows('metal_rates', ofShop(initialData.rates), shopId)
        }
        if (Number.isFinite(initialData.sellerDiscountBelowVisiblePercent)) {
          await seedMissingLocalRows(
            'shop_settings',
            [{
              shop_id: shopId,
              seller_discount_below_visible_percent: initialData.sellerDiscountBelowVisiblePercent ?? 0,
            }],
            shopId,
          )
        }

        // Read all active records from local DB
        const [localProducts, localSales, localReturns, localCashOps, localPresets, localClients, localRates, localSettings] =
          await Promise.all([
            readCatalogProducts(shopId),
            getShopRecords<Sale>('sales', shopId),
            getShopRecords<SaleReturn>('sale_returns', shopId),
            getShopRecords<CashOperation>('cash_operations', shopId),
            getShopRecords<any>('cash_reason_presets', shopId),
            getShopRecords<Customer>('customers', shopId),
            getShopRecords<MetalRate>('metal_rates', shopId),
            getShopRecords<Pick<ShopSettings, 'shop_id' | 'seller_discount_below_visible_percent'>>('shop_settings', shopId),
          ])

        if (mounted) {
          setProducts(localProducts)
          setSales(localSales)
          setReturns(localReturns)
          setCash({
            operations: localCashOps,
            presets: localPresets,
            ledgerBalance: initialData.cash?.ledgerBalance ?? null,
          })
          setClients(localClients)
          setRates(localRates)
          const localSetting = localSettings.find((row) => row.shop_id === shopId)
          setSellerDiscountBelowVisiblePercent(
            Number.isFinite(Number(localSetting?.seller_discount_below_visible_percent))
              ? Number(localSetting?.seller_discount_below_visible_percent)
              : initialData.sellerDiscountBelowVisiblePercent ?? 0,
          )
          setIsReady(true)
        }

        // Start background Sync Engine
        if (mounted) void syncEngine.init(shopId)
      } catch (err) {
        console.error('Error initializing local CRM database:', err)
        if (mounted) setIsReady(true)
      }
    }

    initData()

    // Listen to phase 1 ready event
    const onPhase1Ready = async () => {
      const refreshedProducts = await readCatalogProducts(shopId)
      if (mounted) setProducts(refreshedProducts)
    }

    const refreshAfterSaleSync = async () => {
      const [refreshedProducts, refreshedSales, refreshedClients, serverCash] = await Promise.all([
        readCatalogProducts(shopId),
        getShopRecords<Sale>('sales', shopId),
        getShopRecords<Customer>('customers', shopId),
        getCashData().catch((error) => {
          console.warn('Could not refresh the server cash ledger after sale sync:', error)
          return null
        }),
      ])
      // Keep the sale marked provisional if its authoritative cash total could
      // not be refreshed; removing its overlay would briefly show the old sum.
      if (!mounted || !serverCash) return
      setProducts(refreshedProducts)
      setSales(refreshedSales)
      setClients(refreshedClients)
      setCash((previous) => ({ ...previous, ledgerBalance: serverCash.ledgerBalance }))
    }

    const refreshAfterInitialSync = async () => {
      const [
        refreshedProducts,
        refreshedSales,
        refreshedReturns,
        refreshedCashOperations,
        refreshedPresets,
        refreshedClients,
        refreshedRates,
        refreshedSettings,
      ] = await Promise.all([
        readCatalogProducts(shopId),
        getShopRecords<Sale>('sales', shopId),
        getShopRecords<SaleReturn>('sale_returns', shopId),
        getShopRecords<CashOperation>('cash_operations', shopId),
        getShopRecords<any>('cash_reason_presets', shopId),
        getShopRecords<Customer>('customers', shopId),
        getShopRecords<MetalRate>('metal_rates', shopId),
        getShopRecords<Pick<ShopSettings, 'shop_id' | 'seller_discount_below_visible_percent'>>('shop_settings', shopId),
      ])
      if (!mounted) return
      setProducts(refreshedProducts)
      setSales(refreshedSales)
      setReturns(refreshedReturns)
      setCash((previous) => ({
        ...previous,
        operations: refreshedCashOperations,
        presets: refreshedPresets,
      }))
      setClients(refreshedClients)
      setRates(refreshedRates)
      const localSetting = refreshedSettings.find((row) => row.shop_id === shopId)
      setSellerDiscountBelowVisiblePercent(
        Number.isFinite(Number(localSetting?.seller_discount_below_visible_percent))
          ? Number(localSetting?.seller_discount_below_visible_percent)
          : initialData.sellerDiscountBelowVisiblePercent ?? 0,
      )
    }

    const onSaleSyncStateChanged = () => {
      void refreshAfterSaleSync()
    }
    const onInitialSyncComplete = () => {
      void refreshAfterInitialSync()
    }

    window.addEventListener('aura:phase1_ready', onPhase1Ready)
    window.addEventListener('aura:sale_sync_state_changed', onSaleSyncStateChanged)
    window.addEventListener('aura:initial_sync_complete', onInitialSyncComplete)
    window.addEventListener('aura:data_changed', onInitialSyncComplete)
    return () => {
      window.removeEventListener('aura:data_changed', onInitialSyncComplete)
      mounted = false
      window.removeEventListener('aura:phase1_ready', onPhase1Ready)
      window.removeEventListener('aura:sale_sync_state_changed', onSaleSyncStateChanged)
      window.removeEventListener('aura:initial_sync_complete', onInitialSyncComplete)
    }
  }, [shopId, enabled])

  const initialSellerDiscountRef = useRef(initialData.sellerDiscountBelowVisiblePercent ?? 0)
  useEffect(() => {
    const value = initialData.sellerDiscountBelowVisiblePercent ?? 0
    if (initialSellerDiscountRef.current === value) return
    initialSellerDiscountRef.current = value
    setSellerDiscountBelowVisiblePercent(value)
    if (!enabled) return
    void (async () => {
      const [existing] = await getShopRecords<Pick<ShopSettings, 'shop_id' | 'seller_discount_below_visible_percent'>>(
        'shop_settings',
        shopId,
      )
      await bulkPut('shop_settings', [{
        ...existing,
        shop_id: shopId,
        seller_discount_below_visible_percent: value,
      }])
    })().catch((error) => {
      console.warn('Could not cache seller price settings:', error)
    })
  }, [initialData.sellerDiscountBelowVisiblePercent, shopId, enabled])

  useEffect(() => {
    if (enabled) syncEngine.setShopFrozen(shopId, initialData.shopFrozen === true)
  }, [shopId, enabled, initialData.shopFrozen])

  // A successful server cash operation is followed by router.refresh(). Merge
  // newly returned rows into IndexedDB so the local-first view sees them too.
  useEffect(() => {
    if (!enabled || !isReady) return
    let cancelled = false
    const serverCash = initialData.cash
    const syncCashSnapshot = async () => {
      const operations = (serverCash?.operations ?? []).filter(
        (operation) => !operation.shop_id || operation.shop_id === shopId,
      )
      const presets = (serverCash?.presets ?? []).filter(
        (preset) => !preset.shop_id || preset.shop_id === shopId,
      )
      await Promise.all([
        seedMissingLocalRows('cash_operations', operations, shopId),
        seedMissingLocalRows('cash_reason_presets', presets, shopId),
      ])
      const [localOperations, localPresets] = await Promise.all([
        getShopRecords<CashOperation>('cash_operations', shopId),
        getShopRecords<any>('cash_reason_presets', shopId),
      ])
      if (cancelled) return
      setCash({
        operations: localOperations,
        presets: localPresets,
        ledgerBalance: serverCash?.ledgerBalance ?? null,
      })
    }
    void syncCashSnapshot().catch((error) => {
      console.error('Error refreshing local cash data from server props:', error)
    })
    return () => {
      cancelled = true
    }
  }, [shopId, enabled, isReady, initialData.cash])

  // Hydrate newly-created customers after server actions/router.refresh. The
  // offline-first state remains authoritative; this only adds missing rows.
  useEffect(() => {
    const serverClients = (initialData.clients || []).filter(
      (client) => !client.shop_id || client.shop_id === shopId,
    )
    if (!enabled) {
      setClients(serverClients)
      return
    }
    if (!isReady || serverClients.length === 0) return

    let cancelled = false
    const refreshClients = async () => {
      await seedMissingLocalRows('customers', serverClients, shopId)
      const localClients = await getShopRecords<Customer>('customers', shopId)
      if (!cancelled) setClients(localClients)
    }
    void refreshClients().catch((error) => {
      console.error('Error refreshing customers from server data:', error)
    })
    return () => {
      cancelled = true
    }
  }, [shopId, enabled, isReady, initialData.clients])

  // 2. Offline-first Checkout (Sales POS)
  const localCheckout = useCallback(
    async (input: {
      items: SaleItem[]
      discount: number
      payment_method: string
      amount_cash?: number
      amount_electronic?: number
      customer_name: string
      customer_phone: string
      customer_id?: string | null
      bonus_used: number
      receipt_type?: ReceiptType | null
    }) => {
      const selectedCustomer = input.customer_id
        ? clients.find((customer) => customer.id === input.customer_id) ?? null
        : null
      if (input.payment_method === "credit" && !input.customer_id) {
        throw new Error("Для продажи в долг выберите клиента из списка")
      }
      if (input.payment_method === "credit" && !selectedCustomer) {
        throw new Error("Выбранный клиент не найден в локальном каталоге")
      }
      if (!input.items.length) throw new Error('Чек пуст — добавьте хотя бы одну позицию')
      if (input.items.some((item) => Number(item.quantity) !== 1)) {
        throw new Error('Количество каждой позиции должно быть равно 1')
      }

      const clientOpId = createLocalId()
      const saleId = createLocalId()
      const nowIso = new Date().toISOString()
      const items = input.items.map((item) => {
        const price = Number(item.price)
        if (!Number.isFinite(price) || price < 0) throw new Error('В чеке указана некорректная цена')

        if (item.kind === 'scrap') {
          const weight = Number(item.weight)
          if (!Number.isFinite(weight) || weight <= 0) throw new Error('Укажите корректный вес лома')
          return { ...item, kind: 'scrap' as const, product_id: null, quantity: 1, price }
        }

        const candidateId = item.product_id || item.id
        const product = products.find(
          (row) => row.id === candidateId || (item.sku && row.sku === item.sku)
        )
        if (!product) throw new Error('Товар не найден в локальном каталоге')

        return {
          ...item,
          id: product.id,
          product_id: product.id,
          kind: 'product' as const,
          quantity: 1,
          sku: product.sku,
          name: item.name || product.name,
          cost: Number(product.purchase_price) || 0,
          price,
        }
      })

      const productIds = items
        .filter((item) => item.kind !== 'scrap' && item.product_id)
        .map((item) => item.product_id as string)
      if (new Set(productIds).size !== productIds.length) {
        throw new Error('Одно изделие нельзя добавить в чек дважды')
      }

      const subtotal = items.reduce(
        (sum, item) => sum + Number(item.original_price ?? item.price ?? 0),
        0,
      )
      const discount = Math.max(0, Math.min(Number(input.discount) || 0, subtotal))
      const afterDiscount = Math.max(0, subtotal - discount)
      const bonusUsed = Math.max(0, Math.min(Number(input.bonus_used) || 0, afterDiscount))
      const finalPrice = Math.max(0, afterDiscount - bonusUsed)
      const costTotal = items.reduce((sum, item) => sum + Number(item.cost || 0), 0)

      let cashAmount = 0
      let electronicAmount = 0
      if (input.payment_method === 'cash') {
        cashAmount = finalPrice
      } else if (input.payment_method === 'mixed') {
        cashAmount = Math.round(Number(input.amount_cash) || 0)
        electronicAmount = Math.round(Number(input.amount_electronic) || 0)
        if (cashAmount < 0 || electronicAmount < 0 || Math.abs(cashAmount + electronicAmount - finalPrice) > 1) {
          throw new Error('Сумма оплаты не совпадает с итогом чека')
        }
      } else if (input.payment_method === 'card' || input.payment_method === 'transfer') {
        electronicAmount = finalPrice
      } else if (input.payment_method === 'credit') {
        // Долг учитывается отдельно и не должен попадать в кассу.
      } else {
        throw new Error('Выберите корректный способ оплаты')
      }

      const newSale: Sale = {
        id: saleId,
        shop_id: shopId,
        seller_id: initialData.profile.id,
        seller_name: initialData.profile.full_name || null,
        customer_id: input.customer_id || null,
        customer_name: selectedCustomer?.name || input.customer_name || null,
        customer_phone: selectedCustomer?.phone || input.customer_phone || null,
        payment_method: input.payment_method,
        amount_cash: cashAmount,
        amount_electronic: electronicAmount,
        subtotal,
        discount,
        total: finalPrice,
        cost_total: costTotal,
        profit: finalPrice - costTotal,
        bonus_earned: 0,
        bonus_used: bonusUsed,
        items,
        price_below_min_flag: items.some(
          (item) =>
            item.kind !== 'scrap' &&
            item.min_price != null &&
            Number(item.price) < Number(item.min_price),
        ),
        total_price: subtotal,
        final_price: finalPrice,
        created_at: nowIso,
        client_op_id: clientOpId,
        sync_status: 'pending',
        receipt_type: isReceiptType(input.receipt_type) ? input.receipt_type : null,
      }

      let newCashOp: CashOperation | null = null
      if (finalPrice > 0 && input.payment_method !== 'credit') {
        const source =
          cashAmount > 0 && electronicAmount > 0
            ? 'mixed'
            : electronicAmount > 0
              ? 'electronic'
              : 'cash'
        newCashOp = {
          id: createLocalId(),
          shop_id: shopId,
          created_by: initialData.profile.id,
          author_name: initialData.profile.full_name || null,
          type: 'income',
          amount: finalPrice,
          source,
          amount_cash: cashAmount,
          amount_electronic: electronicAmount,
          reason: `Продажа чека #${saleId.slice(0, 8)}`,
          created_at: nowIso,
          client_op_id: `${clientOpId}:cash`,
        } as CashOperation
        newSale.cash_operation_id = newCashOp.id
      }

      const changedProducts = await persistOfflineSale({
        sale: newSale,
        productIds,
        cachedProducts: products,
        cashOperation: newCashOp,
      })
      const changedById = new Map(changedProducts.map((product) => [product.id, product]))
      const updatedProducts = products.map((product) => changedById.get(product.id) || product)

      // Update memory state immediately
      setProducts(updatedProducts)
      setSales((prev) => [newSale, ...prev])
      if (newCashOp) {
        setCash((prev) => ({ ...prev, operations: [newCashOp, ...prev.operations] }))
      }

      return { success: true, sale: newSale }
    },
    [shopId, initialData.profile.id, initialData.profile.full_name, products, clients]
  )

  // 3. Offline-first Return
  const localReturn = useCallback(
    async (input: { saleId: string; itemIndex: number; reason?: string }) => {
      const clientOpId = createLocalId()
      const returnId = createLocalId()
      const nowIso = new Date().toISOString()

      const targetSale = sales.find((s) => s.id === input.saleId)
      if (!targetSale || !targetSale.items || !targetSale.items[input.itemIndex]) {
        throw new Error('Чек или позиция не найдены')
      }

      const item = targetSale.items[input.itemIndex]
      const returnAmount = Number(item.price || targetSale.final_price || 0)

      const newReturn: SaleReturn = {
        id: returnId,
        shop_id: shopId,
        sale_id: targetSale.id,
        item_index: input.itemIndex,
        sku: item.sku,
        product_name: item.name || 'Товар',
        return_amount: returnAmount,
        reason: input.reason || 'Возврат клиентом',
        created_at: nowIso,
        client_op_id: clientOpId,
      } as SaleReturn

      // Restore product status
      const updatedProducts = products.map((p) => {
        if (p.id === item.id || p.sku === item.sku) {
          return { ...p, status: 'in_stock' as const, updated_at: nowIso }
        }
        return p
      })

      // Add cash outcome
      const cashOutOp: CashOperation = {
        id: createLocalId(),
        shop_id: shopId,
        type: 'outcome',
        amount: returnAmount,
        reason: `Возврат по чеку #${targetSale.id.slice(0, 8)} (${item.name || item.sku})`,
        created_at: nowIso,
        client_op_id: `${clientOpId}:cash`,
      } as CashOperation

      // Write to local DB
      await bulkPut('sale_returns', [newReturn])
      await bulkPut('products', updatedProducts.filter((p) => p.id === item.id || p.sku === item.sku))
      await bulkPut('cash_operations', [cashOutOp])

      // Enqueue to Outbox
      await enqueueOutbox({
        client_op_id: clientOpId,
        shop_id: shopId,
        entity: 'sale_returns',
        op_type: 'atomic_return',
        payload: {
          ...newReturn,
          product_id: item.id,
        },
      })

      setReturns((prev) => [newReturn, ...prev])
      setProducts(updatedProducts)
      setCash((prev) => ({ ...prev, operations: [cashOutOp, ...prev.operations] }))

      return { success: true, returnRecord: newReturn }
    },
    [sales, products, shopId]
  )

  // 4. Offline-first Product Management
  const localSaveProduct = useCallback(
    async (productData: Partial<Product>) => {
      const fullProduct = await persistOfflineProduct({
        profile: initialData.profile,
        businessId: initialData.businessId,
        shopFrozen: initialData.shopFrozen,
        product: productData,
      })
      const productId = fullProduct.id

      setProducts((prev) => {
        const exists = prev.some((p) => p.id === productId)
        if (exists) {
          return prev.map((p) => (p.id === productId ? fullProduct : p))
        }
        return [fullProduct, ...prev]
      })

      return fullProduct
    },
    [initialData.profile, initialData.businessId, initialData.shopFrozen]
  )

  // Cache a product already saved by the server without queuing a duplicate
  // create operation. This keeps the local-first UI in sync immediately.
  const cacheSavedProduct = useCallback((product: Product) => {
    setProducts((prev) => {
      const exists = prev.some((row) => row.id === product.id)
      return exists
        ? prev.map((row) => (row.id === product.id ? product : row))
        : [product, ...prev]
    })
    void bulkPut('products', [product]).catch((error) => {
      console.error('Could not cache saved product locally:', error)
    })
  }, [])

  // Apply a committed server undo to the local-first UI/cache without putting
  // it into Outbox again (that would replay the edit and recreate the history).
  const cacheRestoredAction = useCallback(
    async (result: import('@/lib/action-history').UndoActionResult, baseline: UndoLocalBaseline): Promise<boolean> => {
      if (!('record' in result)) {
        // Добавленный товар удалён физически на сервере; журнал удаления очистит
        // кеши других устройств. Продажи и кассовые операции остаются tombstone-ами.
        if (result.shop_id !== shopId) throw new Error('Магазин локального кэша изменился')
        if (result.entity_type === 'product_create') {
          await bulkDelete('products', [result.removed_id])
        } else {
          const removed = { ...result.removed_record, deleted_at: (result.removed_record as any).deleted_at ?? new Date().toISOString() }
          const table = result.entity_type === 'sale' ? 'sales' : 'cash_operations'
          await bulkPut(table, [removed as any])
        }
        if (result.restored_products?.length) await bulkPut('products', result.restored_products as any)
        if (result.removed_cash_operations?.length) await bulkPut('cash_operations', result.removed_cash_operations as any)
        const [p, s, c] = await Promise.all([
          readCatalogProducts(shopId),
          getShopRecords<Sale>('sales', shopId),
          getShopRecords<CashOperation>('cash_operations', shopId),
        ])
        setProducts(p)
        setSales(s)
        setCash((prev) => ({ ...prev, operations: c }))
        return true
      }
      if (result.record.shop_id !== shopId) throw new Error('Магазин локального кэша изменился')
      if (!await commitUndoCache(await getLocalDB(), result, baseline)) return false
      if (result.entity_type === 'product') {
        const product = result.record
        setProducts((prev) => {
          const current = prev.find((row) => row.id === product.id)
          if (undoRecordFingerprint(current) !== baseline.fingerprint) return prev
          if (product.deleted_at) return prev.filter((row) => row.id !== product.id)
          return current
            ? prev.map((row) => row.id === product.id ? {
              ...product, shop_seq_id: product.shop_seq_id ?? row.shop_seq_id,
            } : row)
            : [product, ...prev]
        })
      } else {
        const rate = result.record
        setRates((prev) => {
          const current = prev.find((row) => row.id === rate.id)
          if (undoRecordFingerprint(current) !== baseline.fingerprint) return prev
          return rate.deleted_at ? prev.filter((row) => row.id !== rate.id)
          : current
            ? prev.map((row) => row.id === rate.id ? rate : row)
            : [rate, ...prev]
        })
      }
      return true
    },
    [shopId],
  )

  const localDeleteProduct = useCallback(
    async (productOrId: Product | string) => {
      const productId = typeof productOrId === 'string' ? productOrId : productOrId.id
      await persistOfflineProduct({
        profile: initialData.profile,
        businessId: initialData.businessId,
        shopFrozen: initialData.shopFrozen,
        product: { id: productId },
        remove: true,
      })

      setProducts((prev) => prev.filter((p) => p.id !== productId))
    },
    [initialData.profile, initialData.businessId, initialData.shopFrozen]
  )

  /** Убирает товар после серверного удаления, не ставя операцию в очередь повторно. */
  const cacheDeletedProduct = useCallback(async (productId: string) => {
    setProducts((prev) => prev.filter((product) => product.id !== productId))
    try {
      await bulkDelete('products', [productId])
    } catch (err) {
      // Серверное удаление уже прошло; последующая синхронизация сверит локальный кэш.
      console.warn('[LocalCRM] failed to purge deleted product from IndexedDB:', err)
    }
  }, [])

  // 5. Offline-first Customer Management
  const localAddCustomer = useCallback(
    async (customerData: Partial<Customer>) => {
      const nowIso = new Date().toISOString()
      const clientOpId = createLocalId()
      const customerId = customerData.id || createLocalId()

      const fullCustomer: Customer = {
        ...customerData,
        id: customerId,
        shop_id: shopId,
        created_at: customerData.created_at || nowIso,
        updated_at: nowIso,
      } as Customer

      await bulkPut('customers', [fullCustomer])

      await enqueueOutbox({
        client_op_id: clientOpId,
        shop_id: shopId,
        entity: 'customers',
        op_type: customerData.id ? 'update' : 'create',
        payload: fullCustomer,
      })

      setClients((prev) => {
        const exists = prev.some((c) => c.id === customerId)
        if (exists) {
          return prev.map((c) => (c.id === customerId ? fullCustomer : c))
        }
        return [fullCustomer, ...prev]
      })

      return fullCustomer
    },
    [shopId]
  )

  // 6. Offline-first Cash Operation
  const localAddCashOperation = useCallback(
    async (input: { type: 'income' | 'outcome' | 'collection'; amount: number; reason: string }) => {
      const clientOpId = createLocalId()
      const opId = createLocalId()
      const nowIso = new Date().toISOString()

      const newOp: CashOperation = {
        id: opId,
        shop_id: shopId,
        type: input.type,
        amount: input.amount,
        reason: input.reason,
        created_at: nowIso,
        client_op_id: clientOpId,
      } as CashOperation

      await bulkPut('cash_operations', [newOp])

      await enqueueOutbox({
        client_op_id: clientOpId,
        shop_id: shopId,
        entity: 'cash_operations',
        op_type: 'atomic_cash',
        payload: newOp,
      })

      setCash((prev) => ({ ...prev, operations: [newOp, ...prev.operations] }))
      return newOp
    },
    [shopId]
  )

  return {
    isReady,
    products,
    sales,
    returns,
    cash,
    rates,
    clients,
    sellerDiscountBelowVisiblePercent,
    localCheckout,
    localReturn,
    localSaveProduct,
    cacheSavedProduct,
    cacheRestoredAction,
    localDeleteProduct,
    cacheDeletedProduct,
    localAddCustomer,
    localAddCashOperation,
  }
}
