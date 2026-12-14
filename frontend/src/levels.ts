// Learner level per language (HSK / JLPT / CEFR), remembered in this browser and shared by 받아쓰기 and 대화 연습.
const CEFR: [string, string][] = [['A1', 'A1 입문'], ['A2', 'A2 초급'], ['B1', 'B1 중급'], ['B2', 'B2 중상급'], ['C1', 'C1 고급'], ['C2', 'C2 원어민급']]
export const LEVELS: Record<string, [string, string][]> = {
  zh: [['HSK1', 'HSK1 입문'], ['HSK2', 'HSK2 초급'], ['HSK3', 'HSK3 초중급'], ['HSK4', 'HSK4 중급'], ['HSK5', 'HSK5 중상급'], ['HSK6', 'HSK6 고급']],
  ja: [['N5', 'N5 입문'], ['N4', 'N4 초급'], ['N3', 'N3 중급'], ['N2', 'N2 중상급'], ['N1', 'N1 고급']],
  en: CEFR, it: CEFR, es: CEFR, fr: CEFR, de: CEFR,
}
export const loadLevels = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem('vs-levels') || '{}') } catch { return {} } }
export const saveLevels = (m: Record<string, string>) => localStorage.setItem('vs-levels', JSON.stringify(m))
