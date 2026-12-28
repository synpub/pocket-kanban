import { describe, expect, it } from 'vitest';
import { judgePassword } from '../src/org/password-quality';

const rules = async (password: string, nickname = 'anna') => (await judgePassword(password, nickname)).rules;

describe('the quality of a password', () => {
  it('is not judged before there is something to judge', async () => {
    expect(await judgePassword('', 'anna')).toEqual({ rules: { length: 'waiting', varied: 'waiting', common: 'waiting', nickname: 'waiting' }, strength: null });
  });

  it('does not complain while it is still short', async () => {
    expect(await judgePassword('aa', 'anna')).toEqual({ rules: { length: 'waiting', varied: 'waiting', common: 'waiting', nickname: 'met' }, strength: 'weak' });
  });

  it('follows the rules of the server', async () => {
    expect(await rules('plum-Tractor-42')).toEqual({ length: 'met', varied: 'met', common: 'met', nickname: 'met' });
    expect(await rules('Password123')).toMatchObject({ length: 'met', varied: 'met', common: 'broken' });
    expect(await rules('abababababab')).toMatchObject({ length: 'met', varied: 'broken' });
    expect(await rules('my-ANNA-password')).toMatchObject({ nickname: 'broken' });
    expect(await rules('x1-y'.repeat(33))).toMatchObject({ length: 'broken' });
  });

  it('counts characters, not how they are written', async () => {
    // Five of them, two units each.
    expect(await rules('🍒🚜🌳🍋🍇')).toMatchObject({ length: 'waiting' });
    // Full-width letters are the same as the others.
    expect(await rules('ａｎｎａ-likes-cats')).toMatchObject({ nickname: 'broken' });
  });

  it('knows no nickname before it is written', async () => {
    expect(await rules('plum-Tractor-42', '')).toMatchObject({ nickname: 'met' });
  });

  it.each([
    ['1234567890', 'weak'], ['aaaaaaaaaaaaaaaaaaaaaaaa1!X', 'weak'], ['strawberry', 'weak'], ['Password123', 'weak'], ['my-ANNA-password-is-long-enough', 'weak'],
    ['Summer2026!', 'fair'], ['plum-Tractor-42', 'good'], ['correct horse battery staple', 'strong'], ['kQ7#vR2!xZ9@mT4$', 'strong'],
  ])('says how strong "%s" is: %s', async (password, strength) => {
    expect((await judgePassword(password, 'anna')).strength).toBe(strength);
  });
});
