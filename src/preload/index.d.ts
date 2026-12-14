import type { DeskPetApi } from '@shared/ipc-contract'

declare global {
  interface Window {
    deskPet: DeskPetApi
  }
}

export {}
