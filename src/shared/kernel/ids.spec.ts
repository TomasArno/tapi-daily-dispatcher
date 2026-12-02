import { describe, expect, it } from 'vitest';
import { toBusinessDate } from './business-date.js';
import {
  executionIdOf,
  isProviderId,
  parseExecutionId,
  parseProviderId,
  parseRecordId,
  toProviderId,
  toRecordId,
} from './ids.js';

describe('ids', () => {
  it('accepts record ids of 1 to 128 characters, spaces and non-ASCII letters included', () => {
    expect(parseRecordId('rec-1').ok).toBe(true);
    expect(parseRecordId('12345678901234567890').ok).toBe(true);
    expect(parseRecordId('has space').ok).toBe(true);
    expect(parseRecordId('añejo:ü').ok).toBe(true);
    expect(parseRecordId('x'.repeat(128)).ok).toBe(true);
    expect(parseRecordId('é'.repeat(128)).ok).toBe(true);
  });

  it('rejects empty, blank, overlong and control-character record ids', () => {
    expect(parseRecordId('').ok).toBe(false);
    expect(parseRecordId('   ').ok).toBe(false);
    expect(parseRecordId('x'.repeat(129)).ok).toBe(false);
    expect(parseRecordId('a\nb').ok).toBe(false);
    expect(parseRecordId('a\u0000b').ok).toBe(false);
    expect(parseRecordId('a b').ok).toBe(false);
    expect(parseRecordId('a\ud800b').ok).toBe(false);
    // The id is a key of somebody else's table: it is never rewritten.
    expect(parseRecordId(' padded ')).toEqual({ ok: true, value: ' padded ' });
  });

  it('accepts provider names with spaces and accents up to 128 characters', () => {
    expect(parseProviderId('mercado pago')).toEqual({ ok: true, value: 'mercado pago' });
    expect(parseProviderId('pagó fácil')).toEqual({ ok: true, value: 'pagó fácil' });
    expect(parseProviderId(` ${'p'.repeat(128)} `).ok).toBe(true);
    expect(parseProviderId('p'.repeat(129)).ok).toBe(false);
  });

  it('folds case, padding and Unicode form into one provider', () => {
    const spellings = ['Pagó Fácil', '  pagó fácil ', 'PAGÓ FÁCIL', 'Pagó Fácil'];
    const parsed = spellings.map((raw) => parseProviderId(raw));

    expect(parsed).toEqual(spellings.map(() => ({ ok: true, value: 'pagó fácil' })));
  });

  it('keeps the spelling of the source row in the rejection', () => {
    const parsed = parseProviderId(' Ac\tme ');

    expect(parsed).toMatchObject({ ok: false, error: { raw: ' Ac\tme ' } });
  });

  it('rejects empty, blank or control-character provider ids', () => {
    expect(isProviderId('acme')).toBe(true);
    expect(isProviderId('')).toBe(false);
    expect(isProviderId('   ')).toBe(false);
    expect(isProviderId('ac\tme')).toBe(false);
    expect(isProviderId('ac\u0007me')).toBe(false);
    // Only the canonical form is a ProviderId.
    expect(isProviderId(' acme')).toBe(false);
    expect(isProviderId('Acme')).toBe(false);
    expect(() => toProviderId('')).toThrow(/ProviderId/);
  });

  it('builds the execution id as "<recordId>:<businessDate>" and parses it back', () => {
    const id = executionIdOf(toRecordId('a:b'), toBusinessDate('2026-11-30'));

    expect(id).toBe('a:b:2026-11-30');
    const parsed = parseExecutionId(id);

    expect(parsed).toEqual({ ok: true, value: { recordId: 'a:b', businessDate: '2026-11-30' } });
  });

  it('parses execution ids back unambiguously when the record id itself looks like one', () => {
    for (const raw of ['2026-11-30:x', 'x:2026-11-29', 'a b:2026-11-29:', ':', 'ñ:2026-11-30']) {
      const id = executionIdOf(toRecordId(raw), toBusinessDate('2026-11-30'));

      expect(parseExecutionId(id)).toEqual({
        ok: true,
        value: { recordId: raw, businessDate: '2026-11-30' },
      });
    }
  });

  it('rejects malformed execution ids', () => {
    expect(parseExecutionId('no-date').ok).toBe(false);
    expect(parseExecutionId('rec:2026-13-01').ok).toBe(false);
    expect(parseExecutionId(':2026-11-30').ok).toBe(false);
  });
});
