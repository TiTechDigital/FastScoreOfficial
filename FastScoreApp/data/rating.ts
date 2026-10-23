// The rating scale every rating in the app is coloured by — the bands the big
// score apps use, so a 7.3 reads the same here as it does there:
// 9+ blue, 8+ deep green, 7+ green, 6.5+ yellow, 6+ orange, below that red.
export function ratingScale(v: number): string {
  if (v >= 9) return '#3A6FF5';
  if (v >= 8) return '#00A35A';
  if (v >= 7) return '#21B866';
  if (v >= 6.5) return '#D9A400';
  if (v >= 6) return '#EB7A12';
  return '#E0393E';
}
