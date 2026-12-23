-- =============================================================================
-- Regras de negócio reforçadas no banco (definitivo):
--  1) Setor obrigatório no cadastro/edição de usuários.
--  2) Gestores só visualizam/atribuem CD - GUARDAS e LOJA - GUARDAS;
--     não criam nem designam setores GESTOR / DEPARTAMENTO TI,
--     nem promovem usuários a administrador. Apenas suporte04@baeletrica.com.br.
--  3) Ronda aberta sem check_out_2 é considerada encerrada automaticamente
--     no primeiro 07:00 (America/Manaus) após o início.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT lower(coalesce((SELECT email FROM auth.users WHERE id = auth.uid()), ''))
       = 'suporte04@baeletrica.com.br';
$$;

CREATE OR REPLACE FUNCTION public.assert_setor_atribuivel()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_nome text;
BEGIN
  -- Operações de servidor (service_role / cron) já validam nas server functions.
  IF auth.uid() IS NULL OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.setor_id IS NULL THEN
    RAISE EXCEPTION 'Setor obrigatório: selecione CD - GUARDAS ou LOJA - GUARDAS.';
  END IF;

  SELECT nome INTO v_nome FROM public.setores WHERE id = NEW.setor_id;
  IF v_nome IS NULL OR upper(v_nome) NOT IN ('CD - GUARDAS', 'LOJA - GUARDAS') THEN
    RAISE EXCEPTION 'Gestores só podem atribuir CD - GUARDAS ou LOJA - GUARDAS.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_setor_gestor ON public.profiles;
CREATE TRIGGER trg_profiles_setor_gestor
  BEFORE INSERT OR UPDATE OF setor_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.assert_setor_atribuivel();

CREATE OR REPLACE FUNCTION public.guardar_setores_restritos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_nome text := upper(coalesce(NEW.nome, ''));
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF v_nome LIKE '%GESTOR%' OR v_nome LIKE '%TI%' OR v_nome LIKE '%DEPARTAMENTO%' THEN
    RAISE EXCEPTION 'Apenas a administração pode criar ou alterar setores de GESTOR / DEPARTAMENTO TI.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_setores_restritos_gestor ON public.setores;
CREATE TRIGGER trg_setores_restritos_gestor
  BEFORE INSERT OR UPDATE ON public.setores
  FOR EACH ROW EXECUTE FUNCTION public.guardar_setores_restritos();

CREATE OR REPLACE FUNCTION public.guardar_promocao_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.uid() IS NULL OR public.is_super_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.role = 'admin' THEN
    RAISE EXCEPTION 'Apenas a conta de suporte pode promover usuários a administrador.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_roles_admin_gestor ON public.user_roles;
CREATE TRIGGER trg_user_roles_admin_gestor
  BEFORE INSERT OR UPDATE ON public.user_roles
  FOR EACH ROW EXECUTE FUNCTION public.guardar_promocao_admin();

-- Primeiro 07:00 de America/Manaus em ou após o início da ronda.
CREATE OR REPLACE FUNCTION public.ronda_cutoff_07_manaus(p_inicio timestamptz)
RETURNS timestamptz
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT ((date_trunc('day', p_inicio AT TIME ZONE 'America/Manaus')
           + interval '7 hours') AT TIME ZONE 'America/Manaus')
         + CASE WHEN (p_inicio AT TIME ZONE 'America/Manaus')::time >= interval '7 hours'
                THEN interval '1 day' ELSE interval '0' END;
$$;

CREATE OR REPLACE FUNCTION public.ronda_encerrada_automaticamente(p_inicio timestamptz)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT now() >= public.ronda_cutoff_07_manaus(p_inicio);
$$;

-- View de rondas com status efetivo (não fabrica registros de check_out_2).
CREATE OR REPLACE VIEW public.rondas_status AS
WITH sequencia AS (
  SELECT
    r.user_id,
    r.horario_acao,
    r.tipo_acao,
    r.observacoes,
    row_number() OVER (PARTITION BY r.user_id ORDER BY r.horario_acao, r.id) AS rn,
    lag(r.tipo_acao) OVER (PARTITION BY r.user_id ORDER BY r.horario_acao, r.id) AS prev_tipo
  FROM public.registros_ponto r
),
inicios AS (
  SELECT user_id, horario_acao AS inicio, rn AS inicio_rn,
         coalesce(lead(rn) OVER (PARTITION BY user_id ORDER BY rn) - 1,
                  (SELECT max(rn) FROM sequencia s2 WHERE s2.user_id = sequencia.user_id)) AS fim_rn
  FROM sequencia
  WHERE tipo_acao = 'check_in'
)
SELECT
  i.user_id,
  p.nome,
  s.nome AS setor,
  i.inicio,
  (SELECT max(s3.horario_acao) FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn BETWEEN i.inicio_rn AND i.fim_rn) AS ultimo_registro,
  (SELECT s3.tipo_acao FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn = i.fim_rn) AS ultimo_tipo,
  (SELECT s3.observacoes FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn = i.fim_rn) AS ultima_observacao,
  CASE
    WHEN (SELECT s3.tipo_acao FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn = i.fim_rn) = 'check_out_2'
      THEN 'finalizado'
    WHEN public.ronda_encerrada_automaticamente(i.inicio)
      THEN 'finalizado_auto'
    ELSE 'andamento'
  END AS status,
  CASE
    WHEN (SELECT s3.tipo_acao FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn = i.fim_rn) = 'check_out_2'
      THEN (SELECT max(s3.horario_acao) FROM sequencia s3 WHERE s3.user_id = i.user_id AND s3.rn BETWEEN i.inicio_rn AND i.fim_rn)
    WHEN public.ronda_encerrada_automaticamente(i.inicio)
      THEN public.ronda_cutoff_07_manaus(i.inicio)
    ELSE NULL
  END AS fim_efetivo
FROM inicios i
LEFT JOIN public.profiles p ON p.id = i.user_id
LEFT JOIN public.setores s ON s.id = p.setor_id;

GRANT SELECT ON public.rondas_status TO authenticated;
