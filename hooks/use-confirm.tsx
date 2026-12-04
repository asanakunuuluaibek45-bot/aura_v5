"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ConfirmDialog, type ConfirmDialogProps } from "@/components/shared/ui/confirm-dialog"

type ConfirmOptions = Pick<
  ConfirmDialogProps,
  "title" | "description" | "confirmText" | "cancelText" | "variant"
>

export function useConfirm() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null)
  const promiseRef = useRef<Promise<boolean> | null>(null)

  const settle = useCallback((confirmed: boolean) => {
    const resolve = resolveRef.current
    resolveRef.current = null
    promiseRef.current = null
    setOptions(null)
    resolve?.(confirmed)
  }, [])

  const confirm = useCallback((nextOptions: ConfirmOptions) => {
    if (promiseRef.current) return Promise.resolve(false)

    const promise = new Promise<boolean>((resolve) => {
      resolveRef.current = resolve
    })
    promiseRef.current = promise
    setOptions(nextOptions)
    return promise
  }, [])

  useEffect(() => () => {
    resolveRef.current?.(false)
    resolveRef.current = null
    promiseRef.current = null
  }, [])

  const dialog = options ? (
    <ConfirmDialog
      {...options}
      open
      onOpenChange={(open) => {
        if (!open) settle(false)
      }}
      onConfirm={() => settle(true)}
    />
  ) : null

  return { confirm, dialog }
}
