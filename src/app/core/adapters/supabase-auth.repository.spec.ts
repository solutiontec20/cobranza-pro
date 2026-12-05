import { TestBed } from '@angular/core/testing';
import { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import { Database } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseAuthRepository } from './supabase-auth.repository';

describe('SupabaseAuthRepository auth-state subscription', () => {
  let callback: ((event: AuthChangeEvent, session: Session | null) => void) | undefined;
  let unsubscribe: ReturnType<typeof vi.fn>;
  let repository: SupabaseAuthRepository;

  beforeEach(() => {
    unsubscribe = vi.fn();
    const supabase = {
      auth: {
        onAuthStateChange: vi.fn(
          (listener: (event: AuthChangeEvent, session: Session | null) => void) => {
            callback = listener;
            return { data: { subscription: { unsubscribe } } };
          },
        ),
      },
    } as unknown as SupabaseClient<Database>;

    TestBed.configureTestingModule({
      providers: [SupabaseAuthRepository, { provide: SUPABASE, useValue: supabase }],
    });
    repository = TestBed.inject(SupabaseAuthRepository);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('forwards only the domain auth events and returns an unsubscribe function', () => {
    const listener = vi.fn();
    const unsubscribeFromRepository = repository.subscribeToAuthStateChanges(listener);
    const session = { user: { id: 'user-1' } } as Session;

    callback?.('INITIAL_SESSION', null);
    callback?.('SIGNED_IN', session);
    callback?.('SIGNED_OUT', null);
    callback?.('TOKEN_REFRESHED', session);
    callback?.('USER_UPDATED', session);
    callback?.('PASSWORD_RECOVERY', session);

    expect(listener.mock.calls).toEqual([
      ['INITIAL_SESSION', null],
      ['SIGNED_IN', 'user-1'],
      ['SIGNED_OUT', null],
      ['TOKEN_REFRESHED', 'user-1'],
      ['USER_UPDATED', 'user-1'],
    ]);
    unsubscribeFromRepository();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
