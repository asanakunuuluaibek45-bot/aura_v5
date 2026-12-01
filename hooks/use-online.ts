"use client"

import { createContext, createElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

type ShopFreezeChange = { shopId: string; frozen: boolean }
const ShopFrozenContext = createContext(false)

export function ShopFreezeProvider({
  shopId,
  initialFrozen,
  children,
}: {
  shopId: string | null
  initialFrozen: boolean
  children: ReactNode
}) {
  const [frozen, setFrozen] = useState(initialFrozen)
  const initialState = useRef({ shopId, initialFrozen })

  useEffect(() => {
    if (
      initialState.current.shopId !== shopId ||
      initialState.current.initialFrozen !== initialFrozen
    ) {
      initialState.current = { shopId, initialFrozen }
      setFrozen(initialFrozen)
    }
  }, [shopId, initialFrozen])

  useEffect(() => {
    const onShopFreezeChange = (event: Event) => {
      const detail = (event as CustomEvent<ShopFreezeChange>).detail
      if (detail?.shopId === shopId) setFrozen(detail.frozen)
    }
    window.addEventListener('aura:shop_freeze_changed', onShopFreezeChange)
    return () => window.removeEventListener('aura:shop_freeze_changed', onShopFreezeChange)
  }, [shopId])

  return createElement(ShopFrozenContext.Provider, { value: frozen }, children)
}

export function useShopFrozen() {
  return useContext(ShopFrozenContext)
}

/** Actual browser connectivity, independent of the shop's billing freeze. */
export function useNetworkOnline() {
  const [online, setOnline] = useState(false)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

/** Fail closed until hydration, then react to browser connectivity changes. */
export function useOnline() {
  const online = useNetworkOnline()
  const frozen = useShopFrozen()
  return online && !frozen
}
