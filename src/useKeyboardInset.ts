import { useEffect } from 'react'

interface VirtualKeyboardLike {
  overlaysContent: boolean
  readonly boundingRect: { height: number }
  addEventListener(type: 'geometrychange', listener: () => void): void
  removeEventListener(type: 'geometrychange', listener: () => void): void
}

interface NavigatorWithVirtualKeyboard extends Navigator {
  virtualKeyboard?: VirtualKeyboardLike
}

/** 让虚拟键盘覆盖页面而不是压缩布局，并把键盘高度写入 --keyboard-inset。 */
export function useKeyboardInset() {
  useEffect(() => {
    const root = document.documentElement
    const setInset = (px: number) => {
      root.style.setProperty('--keyboard-inset', `${Math.max(0, Math.round(px))}px`)
    }

    const nav = navigator as NavigatorWithVirtualKeyboard
    const vk = nav.virtualKeyboard

    if (vk) {
      const previous = vk.overlaysContent
      vk.overlaysContent = true
      const onGeometry = () => setInset(vk.boundingRect?.height ?? 0)
      vk.addEventListener('geometrychange', onGeometry)
      onGeometry()

      return () => {
        vk.removeEventListener('geometrychange', onGeometry)
        vk.overlaysContent = previous
        setInset(0)
      }
    }

    const vv = window.visualViewport
    if (vv) {
      const onViewport = () => {
        const covered = window.innerHeight - vv.height - vv.offsetTop
        setInset(covered)
      }
      vv.addEventListener('resize', onViewport)
      vv.addEventListener('scroll', onViewport)
      onViewport()

      return () => {
        vv.removeEventListener('resize', onViewport)
        vv.removeEventListener('scroll', onViewport)
        setInset(0)
      }
    }

    return () => setInset(0)
  }, [])
}
