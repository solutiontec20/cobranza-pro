import { TestBed } from '@angular/core/testing';
import { AuthChangeEvent, SupabaseClient } from '@supabase/supabase-js';
import { Database } from '../supabase/database.types';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseAuthRepository } from './supabase-auth.repository';

describe('SupabaseAuthRepository auth-state subscription', () => {
  let callback: ((event: AuthChangeEvent) => void) | undefined;
  let unsubscribe: ReturnType<typeof vi.fn>;
  let repository: SupabaseAuthRepository;

  beforeEach(() => {
    unsubscribe = vi.fn();
    const supabase = {
      auth: {
        onAuthStateChange: vi.fn((listener: (event: AuthChangeEvent) => void) => {
          callback = listener;
          return { data: { subscription: { unsubscribe } } };
        }),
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

    callback?.('INITIAL_SESSION');
    callback?.('SIGNED_IN');
    callback?.('SIGNED_OUT');
    callback?.('TOKEN_REFRESHED');
    callback?.('USER_UPDATED');
    callback?.('PASSWORD_RECOVERY');

    expect(listener.mock.calls.map(([event]) => event)).toEqual([
      'INITIAL_SESSION',
      'SIGNED_IN',
      'SIGNED_OUT',
      'TOKEN_REFRESHED',
      'USER_UPDATED',
    ]);
    unsubscribeFromRepository();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
