import { useEffect, useRef, useState } from 'react';
import { Link, createFileRoute, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Card, buttonClasses, useToast } from '@/components/ui';
import { completeOpenRouterConnection, essayOpenRouterStatusQuery } from '@/lib/essay-openrouter';

export const Route = createFileRoute('/_app/redacao-openrouter')({
  head: () => ({
    meta: [
      { title: 'Conectar OpenRouter · freenem' },
      { name: 'referrer', content: 'no-referrer' },
    ],
  }),
  component: OpenRouterCallback,
});

function OpenRouterCallback() {
  const started = useRef(false);
  const [error, setError] = useState<string>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void completeOpenRouterConnection().then(
      (status) => {
        qc.setQueryData(essayOpenRouterStatusQuery.queryKey, status);
        toast.success('OpenRouter conectado!');
        void navigate({ to: '/redacao', replace: true });
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : 'Não foi possível conectar ao OpenRouter.');
      },
    );
  }, [navigate, qc, toast]);

  return (
    <Card className="flex flex-col items-start gap-3">
      <h1 className="text-xl">Conectar OpenRouter</h1>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <Link to="/redacao" className={buttonClasses('secondary')}>
            Voltar para redações
          </Link>
        </>
      ) : (
        <p role="status">Conectando sua conta…</p>
      )}
    </Card>
  );
}
