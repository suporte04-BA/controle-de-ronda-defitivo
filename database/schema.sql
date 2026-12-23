-- =============================================================================
-- Schema de referencia do banco local do Controle de Ronda (PostgreSQL 17)
-- Gerado por pg_dump --schema-only a partir do banco inventario_db em 2026-12-23.
-- Inclui: public (app + RLS), auth/storage de compatibilidade, view rondas_status,
-- funcoes auth.uid()/auth.role() locais e grants dos papeis anon/authenticated.
-- Dados NAO fazem parte deste arquivo (ver README.md - restore via backup privado).
-- =============================================================================

--
-- PostgreSQL database dump
--

\restrict sj6pO8KjcZqGy0kIfHuetxaqBAx1eMDMZgRz5qivbgKn8i4N4L5eUS3vNYAa5gx

-- Dumped from database version 17.12
-- Dumped by pg_dump version 17.12

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA auth;


--
-- Name: storage; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA storage;


--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'admin',
    'user'
);


--
-- Name: tipo_acao_ponto; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.tipo_acao_ponto AS ENUM (
    'check_in',
    'check_out_1',
    'check_out_2',
    'meio1',
    'meio2',
    'meio3',
    'meio4',
    'meio5',
    'meio6',
    'meio7',
    'meio8'
);


--
-- Name: role(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::json->>'role',
    current_setting('request.jwt.claim.role', true),
    current_user
  )
$$;


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  SELECT NULLIF(coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::json->>'sub',
    current_setting('request.jwt.claim.sub', true)
  ), '')::uuid
$$;


--
-- Name: assert_setor_atribuivel(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assert_setor_atribuivel() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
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


--
-- Name: guardar_promocao_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guardar_promocao_admin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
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


--
-- Name: guardar_setores_restritos(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guardar_setores_restritos() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'auth'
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


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  INSERT INTO public.profiles (id, nome, email)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'nome', NEW.email), NEW.email);
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'user');
  RETURN NEW;
END;
$$;


--
-- Name: has_role(uuid, public.app_role); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$$;


--
-- Name: is_super_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_super_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public', 'auth'
    AS $$
  SELECT lower(coalesce((SELECT email FROM auth.users WHERE id = auth.uid()), ''))
       = 'suporte04@baeletrica.com.br';
$$;


--
-- Name: ronda_cutoff_07_manaus(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ronda_cutoff_07_manaus(p_inicio timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT ((date_trunc('day', p_inicio AT TIME ZONE 'America/Manaus')
           + interval '7 hours') AT TIME ZONE 'America/Manaus')
         + CASE WHEN (p_inicio AT TIME ZONE 'America/Manaus')::time >= interval '7 hours'
                THEN interval '1 day' ELSE interval '0' END;
$$;


--
-- Name: ronda_encerrada_automaticamente(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.ronda_encerrada_automaticamente(p_inicio timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  SELECT now() >= public.ronda_cutoff_07_manaus(p_inicio);
$$;


--
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: users; Type: TABLE; Schema: auth; Owner: -
--

CREATE TABLE auth.users (
    instance_id uuid,
    id uuid NOT NULL,
    aud text,
    role text,
    email text,
    encrypted_password text,
    email_confirmed_at text,
    invited_at text,
    confirmation_token text,
    confirmation_sent_at text,
    recovery_token text,
    recovery_sent_at text,
    email_change_token_new text,
    email_change text,
    email_change_sent_at text,
    last_sign_in_at text,
    raw_app_meta_data jsonb,
    raw_user_meta_data jsonb,
    is_super_admin text,
    created_at text,
    updated_at text,
    phone text,
    phone_confirmed_at text,
    phone_change text,
    phone_change_token text,
    phone_change_sent_at text,
    confirmed_at text,
    email_change_token_current text,
    email_change_confirm_status bigint,
    banned_until text,
    reauthentication_token text,
    reauthentication_sent_at text,
    is_sso_user boolean,
    deleted_at text,
    is_anonymous boolean
);


--
-- Name: assinaturas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assinaturas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    comprovante_id uuid,
    nome_signatario text NOT NULL,
    cpf_signatario text,
    assinatura_imagem text,
    data_assinatura timestamp with time zone DEFAULT now(),
    ip_address text,
    fotos_entrega jsonb DEFAULT '[]'::jsonb,
    fotos_retirada jsonb DEFAULT '[]'::jsonb,
    funcionario_id uuid
);


--
-- Name: comprovantes_entrega; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.comprovantes_entrega (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    created_by_id uuid,
    contrato_id text,
    contrato text NOT NULL,
    atendente text,
    data text,
    hora text,
    locatario text NOT NULL,
    cpf text,
    rg text,
    fone text,
    contato text,
    endereco text,
    numero text,
    bairro text,
    cidade text,
    estado text,
    cep text,
    local_entrega text,
    telefone_entrega text,
    itens jsonb DEFAULT '[]'::jsonb,
    total numeric DEFAULT 0,
    observacao text,
    status text DEFAULT 'entregue'::text,
    assinado boolean DEFAULT false,
    data_assinatura text,
    nome_signatario text,
    CONSTRAINT comprovantes_entrega_status_check CHECK ((status = ANY (ARRAY['entregue'::text, 'pendente'::text, 'cancelado'::text, 'assinado'::text])))
);


--
-- Name: ct_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ct_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: contratos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contratos (
    id text DEFAULT ('CT-'::text || lpad((nextval('public.ct_seq'::regclass))::text, 3, '0'::text)) NOT NULL,
    cliente text NOT NULL,
    cnpj text,
    equipamentos jsonb DEFAULT '[]'::jsonb,
    inicio date NOT NULL,
    fim date NOT NULL,
    valor_total numeric DEFAULT 0,
    valor_mensal numeric DEFAULT 0,
    status text DEFAULT 'ativo'::text,
    assinado boolean DEFAULT false,
    endereco text,
    bairro text,
    cidade text,
    estado text,
    cep text,
    telefone text,
    email text,
    contato text,
    created_at timestamp with time zone DEFAULT now(),
    referencia text,
    condicoes_devolucao jsonb,
    CONSTRAINT contratos_status_check CHECK ((status = ANY (ARRAY['ativo'::text, 'vencendo'::text, 'vencido'::text, 'cancelado'::text])))
);


--
-- Name: email_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contrato_id text,
    comprovante_id uuid,
    destinatario text NOT NULL,
    assunto text NOT NULL,
    corpo text NOT NULL,
    status text DEFAULT 'pendente'::text,
    erro_msg text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT email_logs_status_check CHECK ((status = ANY (ARRAY['pendente'::text, 'enviado'::text, 'erro'::text])))
);


--
-- Name: eq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.eq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: equipamentos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.equipamentos (
    id text DEFAULT ('EQ-'::text || lpad((nextval('public.eq_seq'::regclass))::text, 3, '0'::text)) NOT NULL,
    nome text NOT NULL,
    categoria text NOT NULL,
    status text DEFAULT 'disponivel'::text,
    cliente text DEFAULT '-'::text,
    contrato text DEFAULT '-'::text,
    locacao_inicio date,
    locacao_fim date,
    valor_mensal numeric DEFAULT 0,
    horas_uso integer DEFAULT 0,
    ultima_revisao date,
    created_at timestamp with time zone DEFAULT now(),
    patrimonio text,
    CONSTRAINT equipamentos_status_check CHECK ((status = ANY (ARRAY['disponivel'::text, 'locado'::text, 'manutencao'::text])))
);


--
-- Name: notas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    titulo text DEFAULT 'Sem titulo'::text,
    conteudo text DEFAULT ''::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: os_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.os_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ordens_servico; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ordens_servico (
    id text DEFAULT ('OS-'::text || lpad((nextval('public.os_seq'::regclass))::text, 3, '0'::text)) NOT NULL,
    cliente text NOT NULL,
    equipamento text NOT NULL,
    tipo text NOT NULL,
    status text DEFAULT 'pendente'::text,
    prioridade text DEFAULT 'normal'::text,
    tecnico text,
    abertura date DEFAULT CURRENT_DATE,
    previsao date,
    valor numeric DEFAULT 0,
    observacoes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ordens_servico_prioridade_check CHECK ((prioridade = ANY (ARRAY['normal'::text, 'alta'::text, 'urgente'::text]))),
    CONSTRAINT ordens_servico_status_check CHECK ((status = ANY (ARRAY['pendente'::text, 'em_andamento'::text, 'concluido'::text, 'cancelado'::text])))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    nome text NOT NULL,
    email text NOT NULL,
    setor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    foto_url text
);


--
-- Name: registros_ponto; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.registros_ponto (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tipo_acao public.tipo_acao_ponto NOT NULL,
    horario_acao timestamp with time zone NOT NULL,
    horario_foto timestamp with time zone DEFAULT now() NOT NULL,
    foto_url text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    observacoes text
);


--
-- Name: setores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.setores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    nome text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: rondas_status; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.rondas_status AS
 WITH sequencia AS (
         SELECT r.user_id,
            r.horario_acao,
            r.tipo_acao,
            r.observacoes,
            row_number() OVER (PARTITION BY r.user_id ORDER BY r.horario_acao, r.id) AS rn,
            lag(r.tipo_acao) OVER (PARTITION BY r.user_id ORDER BY r.horario_acao, r.id) AS prev_tipo
           FROM public.registros_ponto r
        ), inicios AS (
         SELECT sequencia.user_id,
            sequencia.horario_acao AS inicio,
            sequencia.rn AS inicio_rn,
            COALESCE((lead(sequencia.rn) OVER (PARTITION BY sequencia.user_id ORDER BY sequencia.rn) - 1), ( SELECT max(s2.rn) AS max
                   FROM sequencia s2
                  WHERE (s2.user_id = sequencia.user_id))) AS fim_rn
           FROM sequencia
          WHERE (sequencia.tipo_acao = 'check_in'::public.tipo_acao_ponto)
        )
 SELECT i.user_id,
    p.nome,
    s.nome AS setor,
    i.inicio,
    ( SELECT max(s3.horario_acao) AS max
           FROM sequencia s3
          WHERE ((s3.user_id = i.user_id) AND ((s3.rn >= i.inicio_rn) AND (s3.rn <= i.fim_rn)))) AS ultimo_registro,
    ( SELECT s3.tipo_acao
           FROM sequencia s3
          WHERE ((s3.user_id = i.user_id) AND (s3.rn = i.fim_rn))) AS ultimo_tipo,
    ( SELECT s3.observacoes
           FROM sequencia s3
          WHERE ((s3.user_id = i.user_id) AND (s3.rn = i.fim_rn))) AS ultima_observacao,
        CASE
            WHEN (( SELECT s3.tipo_acao
               FROM sequencia s3
              WHERE ((s3.user_id = i.user_id) AND (s3.rn = i.fim_rn))) = 'check_out_2'::public.tipo_acao_ponto) THEN 'finalizado'::text
            WHEN public.ronda_encerrada_automaticamente(i.inicio) THEN 'finalizado_auto'::text
            ELSE 'andamento'::text
        END AS status,
        CASE
            WHEN (( SELECT s3.tipo_acao
               FROM sequencia s3
              WHERE ((s3.user_id = i.user_id) AND (s3.rn = i.fim_rn))) = 'check_out_2'::public.tipo_acao_ponto) THEN ( SELECT max(s3.horario_acao) AS max
               FROM sequencia s3
              WHERE ((s3.user_id = i.user_id) AND ((s3.rn >= i.inicio_rn) AND (s3.rn <= i.fim_rn))))
            WHEN public.ronda_encerrada_automaticamente(i.inicio) THEN public.ronda_cutoff_07_manaus(i.inicio)
            ELSE NULL::timestamp with time zone
        END AS fim_efetivo
   FROM ((inicios i
     LEFT JOIN public.profiles p ON ((p.id = i.user_id)))
     LEFT JOIN public.setores s ON ((s.id = p.setor_id)));


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL
);


--
-- Name: buckets; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.buckets (
    id text NOT NULL,
    name text,
    owner text,
    created_at text,
    updated_at text,
    public boolean,
    avif_autodetection boolean,
    file_size_limit text,
    allowed_mime_types text,
    owner_id text,
    type text,
    versioning_status text,
    lifecycle_configuration text,
    lifecycle_configuration_generation text
);


--
-- Name: objects; Type: TABLE; Schema: storage; Owner: -
--

CREATE TABLE storage.objects (
    id uuid NOT NULL,
    bucket_id text,
    name text,
    owner uuid,
    created_at text,
    updated_at text,
    last_accessed_at text,
    metadata jsonb,
    path_tokens jsonb,
    version uuid,
    owner_id uuid,
    user_metadata jsonb,
    archived_at text,
    is_delete_marker boolean,
    is_versioned boolean
);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: -
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: assinaturas assinaturas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assinaturas
    ADD CONSTRAINT assinaturas_pkey PRIMARY KEY (id);


--
-- Name: comprovantes_entrega comprovantes_entrega_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comprovantes_entrega
    ADD CONSTRAINT comprovantes_entrega_pkey PRIMARY KEY (id);


--
-- Name: contratos contratos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contratos
    ADD CONSTRAINT contratos_pkey PRIMARY KEY (id);


--
-- Name: email_logs email_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_logs
    ADD CONSTRAINT email_logs_pkey PRIMARY KEY (id);


--
-- Name: equipamentos equipamentos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.equipamentos
    ADD CONSTRAINT equipamentos_pkey PRIMARY KEY (id);


--
-- Name: notas notas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notas
    ADD CONSTRAINT notas_pkey PRIMARY KEY (id);


--
-- Name: ordens_servico ordens_servico_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ordens_servico
    ADD CONSTRAINT ordens_servico_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: registros_ponto registros_ponto_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.registros_ponto
    ADD CONSTRAINT registros_ponto_pkey PRIMARY KEY (id);


--
-- Name: setores setores_nome_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.setores
    ADD CONSTRAINT setores_nome_key UNIQUE (nome);


--
-- Name: setores setores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.setores
    ADD CONSTRAINT setores_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_user_id_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);


--
-- Name: buckets buckets_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.buckets
    ADD CONSTRAINT buckets_pkey PRIMARY KEY (id);


--
-- Name: objects objects_pkey; Type: CONSTRAINT; Schema: storage; Owner: -
--

ALTER TABLE ONLY storage.objects
    ADD CONSTRAINT objects_pkey PRIMARY KEY (id);


--
-- Name: idx_as_comprovante; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_as_comprovante ON public.assinaturas USING btree (comprovante_id);


--
-- Name: idx_as_fotos_entrega; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_as_fotos_entrega ON public.assinaturas USING gin (fotos_entrega);


--
-- Name: idx_as_fotos_retirada; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_as_fotos_retirada ON public.assinaturas USING gin (fotos_retirada);


--
-- Name: idx_ce_contrato; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ce_contrato ON public.comprovantes_entrega USING btree (contrato);


--
-- Name: idx_ce_contrato_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ce_contrato_id ON public.comprovantes_entrega USING btree (contrato_id);


--
-- Name: idx_ce_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ce_created ON public.comprovantes_entrega USING btree (created_at DESC);


--
-- Name: idx_ct_cliente; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ct_cliente ON public.contratos USING btree (cliente);


--
-- Name: idx_ct_fim; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ct_fim ON public.contratos USING btree (fim);


--
-- Name: idx_ct_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ct_status ON public.contratos USING btree (status);


--
-- Name: idx_el_contrato; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_el_contrato ON public.email_logs USING btree (contrato_id);


--
-- Name: idx_el_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_el_created ON public.email_logs USING btree (created_at DESC);


--
-- Name: idx_eq_categoria; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eq_categoria ON public.equipamentos USING btree (categoria);


--
-- Name: idx_eq_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eq_created ON public.equipamentos USING btree (created_at DESC);


--
-- Name: idx_eq_nome_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eq_nome_lower ON public.equipamentos USING btree (lower(nome));


--
-- Name: idx_eq_patrimonio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eq_patrimonio ON public.equipamentos USING btree (patrimonio);


--
-- Name: idx_eq_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_eq_status ON public.equipamentos USING btree (status);


--
-- Name: idx_equipamentos_patrimonio; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_equipamentos_patrimonio ON public.equipamentos USING btree (patrimonio);


--
-- Name: idx_no_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_no_updated ON public.notas USING btree (updated_at DESC);


--
-- Name: idx_os_cliente; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_os_cliente ON public.ordens_servico USING btree (cliente);


--
-- Name: idx_os_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_os_created ON public.ordens_servico USING btree (created_at DESC);


--
-- Name: idx_os_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_os_status ON public.ordens_servico USING btree (status);


--
-- Name: idx_registros_user_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_registros_user_created ON public.registros_ponto USING btree (user_id, created_at DESC);


--
-- Name: users on_auth_user_created; Type: TRIGGER; Schema: auth; Owner: -
--

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();


--
-- Name: profiles trg_profiles_setor_gestor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_profiles_setor_gestor BEFORE INSERT OR UPDATE OF setor_id ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.assert_setor_atribuivel();


--
-- Name: setores trg_setores_restritos_gestor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_setores_restritos_gestor BEFORE INSERT OR UPDATE ON public.setores FOR EACH ROW EXECUTE FUNCTION public.guardar_setores_restritos();


--
-- Name: user_roles trg_user_roles_admin_gestor; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_user_roles_admin_gestor BEFORE INSERT OR UPDATE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.guardar_promocao_admin();


--
-- Name: comprovantes_entrega update_comprovantes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_comprovantes_updated_at BEFORE UPDATE ON public.comprovantes_entrega FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: notas update_notas_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_notas_updated_at BEFORE UPDATE ON public.notas FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: ordens_servico update_ordens_servico_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_ordens_servico_updated_at BEFORE UPDATE ON public.ordens_servico FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: assinaturas assinaturas_comprovante_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assinaturas
    ADD CONSTRAINT assinaturas_comprovante_id_fkey FOREIGN KEY (comprovante_id) REFERENCES public.comprovantes_entrega(id) ON DELETE CASCADE;


--
-- Name: assinaturas assinaturas_funcionario_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assinaturas
    ADD CONSTRAINT assinaturas_funcionario_id_fkey FOREIGN KEY (funcionario_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: comprovantes_entrega comprovantes_entrega_contrato_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comprovantes_entrega
    ADD CONSTRAINT comprovantes_entrega_contrato_id_fkey FOREIGN KEY (contrato_id) REFERENCES public.contratos(id) ON DELETE SET NULL;


--
-- Name: comprovantes_entrega comprovantes_entrega_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.comprovantes_entrega
    ADD CONSTRAINT comprovantes_entrega_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES auth.users(id);


--
-- Name: email_logs email_logs_comprovante_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_logs
    ADD CONSTRAINT email_logs_comprovante_id_fkey FOREIGN KEY (comprovante_id) REFERENCES public.comprovantes_entrega(id) ON DELETE SET NULL;


--
-- Name: email_logs email_logs_contrato_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_logs
    ADD CONSTRAINT email_logs_contrato_id_fkey FOREIGN KEY (contrato_id) REFERENCES public.contratos(id) ON DELETE SET NULL;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_setor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_setor_id_fkey FOREIGN KEY (setor_id) REFERENCES public.setores(id) ON DELETE SET NULL;


--
-- Name: registros_ponto registros_ponto_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.registros_ponto
    ADD CONSTRAINT registros_ponto_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles admin deletes profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin deletes profile" ON public.profiles FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: registros_ponto admin deletes registros; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin deletes registros" ON public.registros_ponto FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: profiles admin inserts profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin inserts profile" ON public.profiles FOR INSERT TO authenticated WITH CHECK (((id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)));


--
-- Name: setores admin manage setores; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin manage setores" ON public.setores TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role)) WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: registros_ponto admin manages registros; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin manages registros" ON public.registros_ponto FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: user_roles admin manages roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "admin manages roles" ON public.user_roles TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role)) WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: assinaturas as_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY as_select_anon ON public.assinaturas FOR SELECT TO anon USING (true);


--
-- Name: assinaturas as_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY as_select_auth ON public.assinaturas FOR SELECT TO authenticated USING (true);


--
-- Name: assinaturas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.assinaturas ENABLE ROW LEVEL SECURITY;

--
-- Name: setores auth read setores; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "auth read setores" ON public.setores FOR SELECT TO authenticated USING (true);


--
-- Name: comprovantes_entrega ce_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ce_select_anon ON public.comprovantes_entrega FOR SELECT TO anon USING (true);


--
-- Name: comprovantes_entrega ce_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ce_select_auth ON public.comprovantes_entrega FOR SELECT TO authenticated USING (true);


--
-- Name: comprovantes_entrega; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.comprovantes_entrega ENABLE ROW LEVEL SECURITY;

--
-- Name: contratos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contratos ENABLE ROW LEVEL SECURITY;

--
-- Name: contratos ct_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ct_select_anon ON public.contratos FOR SELECT TO anon USING (true);


--
-- Name: contratos ct_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ct_select_auth ON public.contratos FOR SELECT TO authenticated USING (true);


--
-- Name: email_logs el_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY el_select_anon ON public.email_logs FOR SELECT TO anon USING (true);


--
-- Name: email_logs el_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY el_select_auth ON public.email_logs FOR SELECT TO authenticated USING (true);


--
-- Name: email_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: equipamentos eq_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY eq_select_anon ON public.equipamentos FOR SELECT TO anon USING (true);


--
-- Name: equipamentos eq_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY eq_select_auth ON public.equipamentos FOR SELECT TO authenticated USING (true);


--
-- Name: equipamentos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.equipamentos ENABLE ROW LEVEL SECURITY;

--
-- Name: notas no_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_select_anon ON public.notas FOR SELECT TO anon USING (true);


--
-- Name: notas no_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_select_auth ON public.notas FOR SELECT TO authenticated USING (true);


--
-- Name: notas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notas ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles only admin deletes roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "only admin deletes roles" ON public.user_roles FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: user_roles only admin inserts roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "only admin inserts roles" ON public.user_roles FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: user_roles only admin updates roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "only admin updates roles" ON public.user_roles FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role)) WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));


--
-- Name: ordens_servico; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ordens_servico ENABLE ROW LEVEL SECURITY;

--
-- Name: ordens_servico os_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY os_select_anon ON public.ordens_servico FOR SELECT TO anon USING (true);


--
-- Name: ordens_servico os_select_auth; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY os_select_auth ON public.ordens_servico FOR SELECT TO authenticated USING (true);


--
-- Name: profiles pr_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pr_select ON public.profiles FOR SELECT TO authenticated USING ((id = ( SELECT auth.uid() AS uid)));


--
-- Name: profiles pr_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY pr_update ON public.profiles FOR UPDATE TO authenticated USING ((id = ( SELECT auth.uid() AS uid)));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles read own role; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "read own role" ON public.user_roles FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)));


--
-- Name: registros_ponto; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.registros_ponto ENABLE ROW LEVEL SECURITY;

--
-- Name: setores; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.setores ENABLE ROW LEVEL SECURITY;

--
-- Name: registros_ponto user inserts own registro; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "user inserts own registro" ON public.registros_ponto FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));


--
-- Name: profiles user reads own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "user reads own profile" ON public.profiles FOR SELECT TO authenticated USING (((id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)));


--
-- Name: registros_ponto user reads own registros; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "user reads own registros" ON public.registros_ponto FOR SELECT TO authenticated USING (((user_id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)));


--
-- Name: profiles user updates own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "user updates own profile" ON public.profiles FOR UPDATE TO authenticated USING (((id = auth.uid()) OR public.has_role(auth.uid(), 'admin'::public.app_role)));


--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

\unrestrict sj6pO8KjcZqGy0kIfHuetxaqBAx1eMDMZgRz5qivbgKn8i4N4L5eUS3vNYAa5gx

