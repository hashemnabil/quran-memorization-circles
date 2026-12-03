const photos = import.meta.glob<string>('../assets/onboarding/*.webp', {
  eager: true,
  import: 'default',
  query: '?inline',
});

export function schoolPhoto(number: number) {
  return photos['../assets/onboarding/school-' + number + '.webp'];
}
