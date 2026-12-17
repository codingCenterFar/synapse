export function routeNumber(token: string) {
  if (/^\d+$/.test(token)) return Number(token);
  const digits = '零一二三四五六七八九';
  const parts =
    /^(?:([一二三四五六七八九])百)?(?:([一二三四五六七八九])?(十)|零)?([一二三四五六七八九])?$/.exec(
      token.replaceAll('两', '二'),
    );
  if (!parts) return NaN;
  const digit = (d: string) => (d ? digits.indexOf(d) : 0);
  return 100 * digit(parts[1]) + (parts[3] ? 10 * (digit(parts[2]) || 1) : 0) + digit(parts[4]);
}
