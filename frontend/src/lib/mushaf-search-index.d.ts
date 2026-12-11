declare module 'virtual:mushaf-search-index' {
  const entries: readonly (readonly [page: number, surah: number, ayah: number, text: string])[];
  export default entries;
}
