import { AUTH_MESSAGES, authErrorMessage, normalizeEmail, validateLoginForm } from './messages';

describe('validateLoginForm', () => {
  it('accepts a valid email and password', () => {
    expect(validateLoginForm({ email: ' Owner@Cafe.tn ', password: 'secret12' })).toEqual({});
  });

  it('requires both fields', () => {
    expect(validateLoginForm({ email: '  ', password: '' })).toEqual({
      email: 'Saisissez votre adresse e-mail.',
      password: 'Saisissez votre mot de passe.',
    });
  });

  it('rejects a malformed email and a too short password', () => {
    const errors = validateLoginForm({ email: 'owner@cafe', password: '123' });
    expect(errors.email).toBe('Adresse e-mail invalide.');
    expect(errors.password).toMatch(/6 caractères/);
  });

  it('normalises the email', () => {
    expect(normalizeEmail('  Owner@Cafe.TN ')).toBe('owner@cafe.tn');
  });
});

describe('authErrorMessage', () => {
  it('explains wrong credentials without saying which field is wrong', () => {
    expect(authErrorMessage({ name: 'AuthApiError', code: 'invalid_credentials', status: 400 })).toBe(
      AUTH_MESSAGES.invalidCredentials,
    );
    expect(authErrorMessage({ status: 400, message: 'Invalid login credentials' })).toBe(
      AUTH_MESSAGES.invalidCredentials,
    );
  });

  it('detects connection problems', () => {
    expect(authErrorMessage({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' })).toBe(
      AUTH_MESSAGES.network,
    );
    expect(authErrorMessage(new TypeError('Network request failed'))).toBe(AUTH_MESSAGES.network);
  });

  it('maps other known cases', () => {
    expect(authErrorMessage({ code: 'email_not_confirmed', status: 400 })).toBe(AUTH_MESSAGES.emailNotConfirmed);
    expect(authErrorMessage({ code: 'over_request_rate_limit', status: 429 })).toBe(AUTH_MESSAGES.rateLimited);
    expect(authErrorMessage({ code: 'user_banned', status: 403 })).toBe(AUTH_MESSAGES.banned);
    expect(authErrorMessage({ status: 503, message: 'Service Unavailable' })).toBe(AUTH_MESSAGES.server);
  });

  it('falls back to a generic message', () => {
    expect(authErrorMessage(null)).toBe(AUTH_MESSAGES.unknown);
    expect(authErrorMessage('boom')).toBe(AUTH_MESSAGES.unknown);
    expect(authErrorMessage({ status: 400, message: 'something else' })).toBe(AUTH_MESSAGES.unknown);
  });
});
