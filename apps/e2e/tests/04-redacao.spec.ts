import { createHash } from 'node:crypto';
import { test, expect, signUp, setTheme, shot, expectNoHorizontalOverflow } from './fixtures';

const PARAGRAPH =
  'A democratização do acesso à educação de qualidade é um desafio histórico no Brasil, agravado pela desigualdade social e regional. Segundo o sociólogo Pierre Bourdieu, a escola tende a reproduzir as desigualdades culturais. Nesse sentido, é fundamental que o Estado, em parceria com a sociedade civil, amplie investimentos em infraestrutura e formação docente. Além disso, as mídias devem divulgar campanhas de valorização do ensino público, a fim de garantir uma sociedade mais justa. ';
const ESSAY = PARAGRAPH.repeat(2);

test('redação: tema, rascunho com autosave, correção mock e limite diário', async ({
  page,
}, info) => {
  await signUp(page);
  await page.goto('/redacao');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Redação');
  await expect(page.getByText('1 correção gratuita disponível hoje')).toBeVisible();
  await expect(page.getByText('Nenhuma redação ainda')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, info.project.name, 'redacao-temas-light');

  // competências
  await page.getByRole('link', { name: /As 5 competências/ }).click();
  await expect(page.getByText(/Competência 5|C5/).first()).toBeVisible();
  await page.goBack();

  // escreve
  await page.getByRole('link', { name: 'Escrever' }).first().click();
  await expect(page).toHaveURL(/\/redacao\/nova/);
  const area = page.getByRole('textbox');
  await area.fill('Texto curto');
  await expect(page.getByText(/Mínimo de 500 caracteres/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar para correção' })).toBeDisabled();
  await shot(page, info.project.name, 'redacao-editor-light');

  await area.fill(ESSAY);
  await expect(page.getByText('Rascunho salvo')).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/redacao\/[0-9a-f-]{36}$/);
  await setTheme(page, 'dark');
  await shot(page, info.project.name, 'redacao-editor-dark');
  await setTheme(page, 'light');
  await expectNoHorizontalOverflow(page);

  // rascunho persiste após recarregar
  await page.reload();
  await expect(page.getByRole('textbox')).toHaveValue(/democratização/);

  // enviar
  await page.getByRole('button', { name: 'Enviar para correção' }).click();
  await page.getByRole('button', { name: 'Enviar agora' }).click();
  for (const c of ['C1', 'C2', 'C3', 'C4', 'C5']) {
    await expect(page.getByText(new RegExp(`\\b${c}\\b`)).first()).toBeVisible({ timeout: 30_000 });
  }
  await expect(page.getByText(/modo demonstra|estimativa/i).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await shot(page, info.project.name, 'redacao-resultado-light');
  await setTheme(page, 'dark');
  await shot(page, info.project.name, 'redacao-resultado-dark');
  await setTheme(page, 'light');

  // segunda correção no mesmo dia: mensagem de limite, envio bloqueado
  await page.goto('/redacao');
  await expect(page.getByText('Você já usou a correção gratuita de hoje')).toBeVisible();
  await expect(page.getByText(/Próxima disponível em/)).toBeVisible();
  await page.getByRole('link', { name: 'Escrever' }).nth(1).click();
  await page.getByRole('textbox').fill(ESSAY);
  await expect(page.getByText(/Você já usou sua correção gratuita de hoje/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar para correção' })).toBeDisabled();
  await shot(page, info.project.name, 'redacao-limite');
});

test('redação: conecta e desconecta o OpenRouter sem digitar uma chave', async ({ page }) => {
  let connected = false;
  let returnWrongState = true;
  let exchanges = 0;
  let challenge: string | null = null;
  await page.route('https://openrouter.ai/auth?**', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    challenge = params.get('code_challenge');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_verifier')).toBeNull();
    const callback = new URL(params.get('callback_url')!);
    expect(callback.searchParams.get('state')).toMatch(/^[\w-]{43}$/);
    if (returnWrongState) callback.searchParams.set('state', 'wrong-state');
    callback.searchParams.set('code', 'test-oauth-code');
    await route.fulfill({ status: 302, headers: { location: callback.href } });
  });
  await page.route('**/api/v1/essays/openrouter', async (route) => {
    if (route.request().method() === 'POST') {
      exchanges++;
      const body = route.request().postDataJSON() as { code: string; verifier: string };
      expect(body.code).toBe('test-oauth-code');
      expect(createHash('sha256').update(body.verifier).digest('base64url')).toBe(challenge);
      connected = true;
    } else if (route.request().method() === 'DELETE') {
      connected = false;
    }
    await route.fulfill({ json: { enabled: true, connected } });
  });

  await signUp(page);
  await page.goto('/redacao');
  await page.getByRole('button', { name: 'Conectar OpenRouter', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(/expirou ou é inválida/);
  await expect(page).toHaveURL(/\/redacao-openrouter$/);
  expect(exchanges).toBe(0);
  await page.getByRole('link', { name: 'Voltar para redações' }).click();
  returnWrongState = false;
  await page.getByRole('button', { name: 'Conectar OpenRouter', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'OpenRouter conectado' })).toBeVisible();
  expect(exchanges).toBe(1);
  await expect(page).toHaveURL(/\/redacao\/?$/);
  await page.getByRole('button', { name: 'Desconectar OpenRouter' }).click();
  await expect(
    page.getByRole('button', { name: 'Conectar OpenRouter', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('1 correção gratuita disponível hoje')).toBeVisible();
});
