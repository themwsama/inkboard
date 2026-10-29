import { create } from 'zustand'
import { TOAST_MS } from '../app/constants'

export type SettingsSection = 'general' | 'agents' | 'board' | 'keyboard'

export interface Toast {
  id: number
  text: string
  icon: 'check' | 'close'
}

export interface ConfirmRequest {
  title: string
  message: string
  okLabel: string
  danger?: boolean
  onOk(): void
}

interface UiState {
  sidebarOpen: boolean
  /** The chat panel is shown (with the `chat` feature on); ⌘J or its hide control toggles it. */
  chatOpen: boolean
  settingsSection: SettingsSection | null
  switcherOpen: boolean
  newInkboardOpen: boolean
  tourOpen: boolean
  confirm: ConfirmRequest | null
  toasts: Toast[]
  toggleSidebar(): void
  setChatOpen(open: boolean): void
  openSettings(section?: SettingsSection): void
  closeSettings(): void
  setSwitcherOpen(open: boolean): void
  setNewInkboardOpen(open: boolean): void
  setTourOpen(open: boolean): void
  askConfirm(request: ConfirmRequest): void
  closeConfirm(): void
  toast(text: string, icon?: Toast['icon']): void
}

let toastId = 0

export const useUi = create<UiState>((set, get) => ({
  sidebarOpen: true,
  chatOpen: true,
  settingsSection: null,
  switcherOpen: false,
  newInkboardOpen: false,
  tourOpen: false,
  confirm: null,
  toasts: [],
  toggleSidebar: () => set({ sidebarOpen: !get().sidebarOpen }),
  setChatOpen: (open) => set({ chatOpen: open }),
  openSettings: (section = 'general') => set({ settingsSection: section, switcherOpen: false }),
  closeSettings: () => set({ settingsSection: null }),
  setSwitcherOpen: (open) => set({ switcherOpen: open }),
  setNewInkboardOpen: (open) => set({ newInkboardOpen: open, switcherOpen: false }),
  setTourOpen: (open) => set({ tourOpen: open }),
  askConfirm: (request) => set({ confirm: request }),
  closeConfirm: () => set({ confirm: null }),
  toast(text, icon = 'check') {
    const id = ++toastId
    set({ toasts: [...get().toasts, { id, text, icon }] })
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), TOAST_MS)
  },
}))
