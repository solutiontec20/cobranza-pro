import { InjectionToken } from "@angular/core"
import { AccessStatus, ChangePinInput, Profile } from "../models/profile.model"

export interface AuthRepository {
  login(dni: string, pin: string): Promise<Profile>
  currentUser(): Promise<Profile | null>
  subscribeToAuthStateChanges(
    listener: (event: AuthStateEvent, sessionUserId: string | null) => void,
  ): () => void
  currentAccessStatus(): Promise<AccessStatus>
  changePin(input: ChangePinInput): Promise<void>
  logout(): Promise<void>
}

export type AuthStateEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'


export const AUTH_REPOSITORY = new InjectionToken<AuthRepository>("AUTH_REPOSITORY")

