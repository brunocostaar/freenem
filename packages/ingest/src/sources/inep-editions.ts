export const INEP_PDFS = 'https://download.inep.gov.br/enem/provas_e_gabaritos';
const ARCHIVE = 'https://download.inep.gov.br/educacao_basica/enem';

export type InepDay = 1 | 2;
export type InepApplication = 'regular' | 'ppl' | 'digital' | 'belem' | 'segunda' | 'terceira';
export type InepLanguage = 'ingles' | 'espanhol';

export interface InepBooklet {
  prova: string;
  gabarito: string;
  language?: InepLanguage;
  gabaritoZipEntry?: string;
}

export interface InepEdition {
  year: number;
  application: InepApplication;
  day: InepDay;
  color: string;
  booklets: InepBooklet[];
  legacy?: boolean;
  existing?: boolean;
}

export const APPLICATION_NAMES: Record<InepApplication, string> = {
  regular: '',
  ppl: 'PPL',
  digital: 'Digital',
  belem: 'Belém, Ananindeua e Marituba',
  segunda: '2ª aplicação',
  terceira: '3ª aplicação',
};

export const editionKey = ({ application, year, day }: InepEdition) =>
  `${application}-${year}-d${day}`;

export const DAYS = [1, 2] as const;

export function modernBooklet(
  year: number,
  kind: string,
  day: number,
  booklet: number,
  language?: InepLanguage,
): InepBooklet {
  const variant = `${kind}_D${day}_CD${booklet}${language ? `_${language}` : ''}.pdf`;
  return {
    prova: `${INEP_PDFS}/${year}_PV_${variant}`,
    gabarito: `${INEP_PDFS}/${year}_GB_${variant}`,
    ...(language ? { language } : {}),
  };
}

function modern(
  year: number,
  application: InepApplication,
  kind: string,
  offset = 0,
  existing = false,
): InepEdition[] {
  return DAYS.map((day) => ({
    year,
    application,
    day,
    color: 'azul',
    existing,
    booklets:
      application === 'digital' && day === 1
        ? [
            modernBooklet(year, kind, day, 1, 'ingles'),
            modernBooklet(year, kind, day, 1, 'espanhol'),
          ]
        : [modernBooklet(year, kind, day + offset, day === 1 ? 1 : 7)],
  }));
}

function archived(
  year: number,
  application: InepApplication,
  papers: readonly [string, string],
  keys: readonly [string, string],
  colors: readonly [string, string],
): InepEdition[] {
  return DAYS.map((day) => {
    const i = (day - 1) as 0 | 1;
    return {
      year,
      application,
      day,
      color: colors[i],
      legacy: year <= 2016,
      booklets: [
        {
          prova: `${ARCHIVE}/provas/${year}/${papers[i]}`,
          gabarito: `${ARCHIVE}/${keys[i]}`,
        },
      ],
    };
  });
}

export const INEP_EDITIONS: readonly InepEdition[] = [
  ...[2024, 2025, 2026].flatMap((year) => modern(year, 'regular', 'impresso')),
  ...[2020, 2022, 2023, 2024].flatMap((year) => modern(year, 'ppl', 'reaplicacao_PPL', 0, true)),
  ...modern(2025, 'ppl', 'impresso', 4),
  ...modern(2025, 'belem', 'impresso', 2),
  ...[2021, 2022].flatMap((year) => modern(year, 'digital', 'digital')),
  ...DAYS.map((day) => {
    const name = day === 1 ? '03_BRANCO' : '06_CINZA';
    return {
      year: 2011,
      application: 'ppl' as const,
      day,
      color: day === 1 ? 'branco' : 'cinza',
      legacy: true,
      booklets: [
        {
          prova: `${ARCHIVE}/ppl/2011/PPL_ENEM_2011_${name}.pdf`,
          gabarito: 'https://download.inep.gov.br/microdados/microdados_enem_2011.zip',
          gabaritoZipEntry: `ENEM_2011_P2_GAB_${name.slice(0, 2)}_DIA_${day}_${name.slice(3)}.pdf`,
        },
      ],
    };
  }),
  ...archived(
    2012,
    'ppl',
    ['2012_PV_reaplicacao_PPL_D1_CD3.pdf', '2012_PV_reaplicacao_PPL_D2_CD6.pdf'],
    ['ppl/2012/p2_dia1_branco_2012.pdf', 'ppl/2012/p2_dia2_cinza_2012.pdf'],
    ['branco', 'cinza'],
  ),
  ...archived(
    2013,
    'ppl',
    ['2013_PV_reaplicacao_PPL_D1_CD3.pdf', '2013_PV_reaplicacao_PPL_D1_CD6.pdf'],
    [
      'ppl/2013/gabarito_enem_ppl_2013_dia1_branca.pdf',
      'ppl/2013/gabarito_enem_ppl_2013_dia2_cinza.pdf',
    ],
    ['branco', 'cinza'],
  ),
  ...archived(
    2014,
    'ppl',
    ['2014_PPL_PV_D1_CD3.pdf', '2014_PPL_PV_D2_CD6.pdf'],
    ['provas/2014/2014_PPL_GB_D1_CD3.pdf', 'provas/2014/2014_PPL_GB_D2_CD6.pdf'],
    ['branco', 'cinza'],
  ),
  ...archived(
    2015,
    'ppl',
    ['2015_PV_reaplicacao_PPL_D1_CD9.pdf', '2015_PV_reaplicacao_PPL_D2_CD13.pdf'],
    [
      'ppl/2015/GAB_ENEM2015_2aAPLICACAO_DIA1_CADERNO_9.pdf',
      'ppl/2015/GAB_ENEM2015_2aAPLICACAO_DIA2_CADERNO_13.pdf',
    ],
    ['branco', 'cinza'],
  ),
  ...archived(
    2016,
    'ppl',
    ['2016_PV_reaplicacao_PPL_D1_CD9.pdf', '2016_PV_reaplicacao_PPL_D2_CD13.pdf'],
    ['ppl/2016/gabarito_caderno_branco_9_2016.pdf', 'ppl/2016/gabarito_caderno_cinza_13_2016.pdf'],
    ['branco', 'cinza'],
  ),
  {
    year: 2016,
    application: 'segunda',
    day: 2,
    color: 'amarelo',
    legacy: true,
    booklets: [
      {
        prova: `${ARCHIVE}/provas/2016/P2_05_AMARELO_LC_MT_2016_REG.pdf`,
        gabarito: `${ARCHIVE}/gabaritos/2016/GAB_ENEM_2016_DIA_2_05_AMARELO_2.pdf`,
      },
    ],
  },
  ...archived(
    2017,
    'ppl',
    ['2017_PV_reaplicacao_PPL_D1_CD3.pdf', '2017_PV_reaplicacao_PPL_D2_CD7.pdf'],
    [
      'ppl/2017/gabaritos/GAB_ENEM_2017_2_APL_DIA_1_Branco_cad_3.pdf',
      'ppl/2017/gabaritos/GAB_ENEM_2017_2_APL_DIA_2_Azul_cad-7.pdf',
    ],
    ['branco', 'azul'],
  ),
  ...archived(
    2018,
    'ppl',
    ['2018_PV_reaplicacao_PPL_D1_CD13.pdf', '2018_PV_reaplicacao_PPL_D2_CD19.pdf'],
    [
      'gabaritos/2018/GAB_ENEM_2018_DIA_1_P2_Azul.pdf',
      'gabaritos/2018/GAB_ENEM_2018_DIA_2_P2_Azul.pdf',
    ],
    ['azul', 'azul'],
  ),
  ...archived(
    2019,
    'ppl',
    ['2019_PV_reaplicacao_PPL_D1_CD1.pdf', '2019_PV_reaplicacao_PPL_D2_CD7.pdf'],
    [
      'ppl/2019/gabaritos/gabarito_1_dia_caderno_1_azul_2_aplicacao.pdf',
      'ppl/2019/gabaritos/gabarito_2_dia_caderno_7_azul_2_aplicacao.pdf',
    ],
    ['azul', 'azul'],
  ),
];
