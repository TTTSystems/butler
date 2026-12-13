/* Butler-Demo: eine kleine Supabase-Nachbildung im Browser.
   Die echte Butler-Datenbank (Postgres als WebAssembly, PGlite) läuft komplett im Browser.
   Diese Datei übersetzt die Anfragen der App (REST, Anmeldung, Speicher) in SQL.
   Nichts verlässt das Gerät, beim Neuladen ist alles wieder wie am Anfang. */
'use strict';
(function (root) {
  const enc = s => btoa(unescape(encodeURIComponent(JSON.stringify(s)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const dec = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
  const qi = s => '"' + String(s).replace(/"/g, '""') + '"';
  const json = (status, body, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const pgErr = e => json(400, { code: e.code || 'P0001', message: e.message, details: e.detail || null, hint: e.hint || null });

  function makeFetch(db, opts = {}) {
    const meta = { fn: {}, pk: {}, cols: {} };
    const blobs = opts.blobs || new Map();

    async function fnInfo(name) {
      if (meta.fn[name]) return meta.fn[name];
      const r = await db.query(`select p.oid, p.proretset, t.typtype, t.typname, p.proargnames, p.proargmodes,
          (select array_agg(format_type(x, null) order by o) from unnest(p.proargtypes) with ordinality u(x, o)) as types
        from pg_proc p join pg_type t on t.oid = p.prorettype where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [name]);
      return meta.fn[name] = r.rows;
    }
    async function pkOf(table) {
      if (meta.pk[table]) return meta.pk[table];
      const r = await db.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ('public.' || quote_ident($1))::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)`, [table]);
      return meta.pk[table] = r.rows.map(x => x.attname);
    }

    // Filter aus der Adresse (col=op.value)
    function where(params, args) {
      const conds = [];
      const val = v => { args.push(v); return '$' + args.length; };
      const one = (col, expr) => {
        let neg = false;
        if (expr.startsWith('not.')) { neg = true; expr = expr.slice(4); }
        const dot = expr.indexOf('.');
        const op = expr.slice(0, dot), v = expr.slice(dot + 1);
        const c = col.includes('->') ? col : qi(col);
        let s;
        switch (op) {
          case 'eq': s = `${c} = ${val(v)}`; break;
          case 'neq': s = `${c} <> ${val(v)}`; break;
          case 'gt': s = `${c} > ${val(v)}`; break;
          case 'gte': s = `${c} >= ${val(v)}`; break;
          case 'lt': s = `${c} < ${val(v)}`; break;
          case 'lte': s = `${c} <= ${val(v)}`; break;
          case 'like': s = `${c}::text like ${val(v.replace(/\*/g, '%'))}`; break;
          case 'ilike': s = `${c}::text ilike ${val(v.replace(/\*/g, '%'))}`; break;
          case 'is': s = `${c} is ${({ null: 'null', true: 'true', false: 'false' })[v] || 'null'}`; break;
          case 'in': {
            const items = []; let cur = '', q = false;
            for (const ch of v.replace(/^\(|\)$/g, '')) {
              if (ch === '"') { q = !q; continue; }
              if (ch === ',' && !q) { items.push(cur); cur = ''; continue; }
              cur += ch;
            }
            if (cur !== '' || items.length) items.push(cur);
            s = items.length ? `${c}::text = any(${val(items)}::text[])` : 'false'; break;
          }
          case 'cs': s = `${c} @> ${val(v)}`; break;
          case 'cd': s = `${c} <@ ${val(v)}`; break;
          case 'ov': s = `${c} && ${val(v)}`; break;
          default: throw new Error('Filter nicht unterstützt: ' + op);
        }
        return neg ? `not (${s})` : s;
      };
      for (const [k, v] of params) {
        if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
        if (k === 'or' || k === 'and') {
          const parts = v.replace(/^\(|\)$/g, '').split(',').map(p => { const i = p.indexOf('.'); return one(p.slice(0, i), p.slice(i + 1)); });
          conds.push('(' + parts.join(k === 'or' ? ' or ' : ' and ') + ')');
          continue;
        }
        conds.push(one(k, v));
      }
      return conds.length ? ' where ' + conds.join(' and ') : '';
    }
    const selectList = s => !s || s === '*' ? '*' : s.split(',').map(x => x.trim()).filter(Boolean).map(x => x === '*' ? '*' : qi(x)).join(', ');
    function orderBy(o) {
      if (!o) return '';
      return ' order by ' + o.split(',').map(p => {
        const [c, ...m] = p.split('.');
        return qi(c) + (m.includes('desc') ? ' desc' : ' asc') + (m.includes('nullsfirst') ? ' nulls first' : m.includes('nullslast') ? ' nulls last' : '');
      }).join(', ');
    }

    // Wer fragt? (Schlüssel aus der Anmeldung + Familie aus der Kopfzeile)
    function who(headers) {
      const a = headers.get('authorization') || '';
      const tok = a.replace(/^Bearer\s+/i, '');
      let claims = null;
      if (tok.split('.').length === 3) { try { const p = dec(tok.split('.')[1]); if (p.sub && p.exp * 1000 > Date.now()) claims = p; } catch { } }
      return { claims, fam: headers.get('x-family') || '' };
    }
    async function asUser(w, fn) {
      return db.transaction(async tx => {
        const claims = w.claims ? { sub: w.claims.sub, role: 'authenticated', email: w.claims.email, user_metadata: w.claims.user_metadata || {} } : { role: 'anon' };
        await tx.query(`select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true),
          set_config('request.headers', $3, true), set_config('butler.family', '', true)`,
          [JSON.stringify(claims), w.claims?.sub || '', JSON.stringify({ 'x-family': w.fam })]);
        await tx.query(`set local role ${w.claims ? 'authenticated' : 'anon'}`);
        return fn(tx);
      });
    }

    async function rest(method, path, params, headers, body) {
      const w = who(headers);
      const prefer = headers.get('prefer') || '';
      const single = /vnd\.pgrst\.object/.test(headers.get('accept') || '');
      if (path.startsWith('rpc/')) {
        const name = path.slice(4);
        const cands = await fnInfo(name);
        const a = body ? JSON.parse(body) : Object.fromEntries(params);
        const keys = Object.keys(a);
        const f = cands.find(c => keys.every(k => (c.proargnames || []).includes(k))) || cands[0];
        if (!f) return json(404, { code: 'PGRST202', message: 'Funktion fehlt: ' + name });
        const args = [], parts = [];
        keys.forEach(k => {
          const i = f.proargnames.indexOf(k), t = f.types?.[i] || 'text';
          const v = a[k];
          if (v === null || v === undefined) { parts.push(`${qi(k)} => null::${t}`); return; }
          if (/\[\]$/.test(t)) { args.push(JSON.stringify(v)); parts.push(`${qi(k)} => (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text($${args.length}::jsonb) x)::${t}`); }
          else if (/^jsonb?$/.test(t)) { args.push(JSON.stringify(v)); parts.push(`${qi(k)} => $${args.length}::${t}`); }
          else { args.push(typeof v === 'object' ? JSON.stringify(v) : String(v)); parts.push(`${qi(k)} => $${args.length}::${t}`); }
        });
        const call = `public.${qi(name)}(${parts.join(', ')})`;
        const sql = f.proretset ? `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) as r from ${call} t`
          : f.typname === 'void' ? `select null::jsonb as r from (select ${call}) x`
            : `select to_jsonb(${call}) as r`;
        try {
          const r = await asUser(w, tx => tx.query(sql, args));
          let out = r.rows[0]?.r ?? null;
          if (f.typtype === 'c' && !f.proretset && out && Object.values(out).every(v => v === null)) out = null;
          return json(200, out);
        } catch (e) { return pgErr(e); }
      }
      const table = path;
      const args = [];
      try {
        if (method === 'GET' || method === 'HEAD') {
          const w2 = where(params, args);
          let sql = `select ${selectList(params.get('select'))} from public.${qi(table)}${w2}${orderBy(params.get('order'))}`;
          if (params.get('limit')) sql += ' limit ' + (+params.get('limit'));
          if (params.get('offset')) sql += ' offset ' + (+params.get('offset'));
          const countSql = /count=exact/.test(prefer) ? `select count(*)::int as n from public.${qi(table)}${w2}` : null;
          const [rows, cnt] = await asUser(w, async tx => [(await tx.query(sql, args)).rows, countSql ? (await tx.query(countSql, args)).rows[0].n : null]);
          const h = countSql ? { 'content-range': `0-${Math.max(0, rows.length - 1)}/${cnt}` } : {};
          if (method === 'HEAD') return new Response(null, { status: 200, headers: h });
          if (single) {
            if (rows.length !== 1) return json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null });
            return json(200, rows[0], h);
          }
          return json(200, rows, h);
        }
        if (method === 'POST') {
          let rows = JSON.parse(body || '[]'); if (!Array.isArray(rows)) rows = [rows];
          if (!rows.length) return json(201, []);
          const cols = params.get('columns') ? params.get('columns').split(',').map(c => c.replace(/"/g, '')) : [...new Set(rows.flatMap(r => Object.keys(r)))];
          args.push(JSON.stringify(rows));
          let sql = `insert into public.${qi(table)} (${cols.map(qi).join(', ')}) select ${cols.map(qi).join(', ')} from jsonb_populate_recordset(null::public.${qi(table)}, $1::jsonb)`;
          if (/resolution=/.test(prefer)) {
            const target = params.get('on_conflict') ? params.get('on_conflict').split(',') : await pkOf(table);
            const upd = cols.filter(c => !target.includes(c));
            sql += ` on conflict (${target.map(qi).join(', ')}) ` + (/ignore-duplicates/.test(prefer) || !upd.length ? 'do nothing' : 'do update set ' + upd.map(c => `${qi(c)} = excluded.${qi(c)}`).join(', '));
          }
          sql += ' returning *';
          const out = await asUser(w, tx => tx.query(sql, args));
          const res = /return=representation/.test(prefer) ? (single ? out.rows[0] ?? null : out.rows) : undefined;
          return res === undefined ? new Response(null, { status: 201 }) : json(201, res);
        }
        if (method === 'PATCH') {
          const obj = JSON.parse(body || '{}'); const cols = Object.keys(obj);
          args.push(JSON.stringify(obj));
          const sql = `update public.${qi(table)} set (${cols.map(qi).join(', ')}) = (select ${cols.map(qi).join(', ')} from jsonb_populate_record(null::public.${qi(table)}, $1::jsonb))${where(params, args)} returning *`;
          const sql2 = cols.length === 1 ? sql.replace(/set \(([^)]*)\) = \(select ([^)]*) from/, 'set $1 = (select $2 from') : sql;
          const out = await asUser(w, tx => tx.query(sql2, args));
          return /return=representation/.test(prefer) ? json(200, single ? out.rows[0] ?? null : out.rows) : new Response(null, { status: 204 });
        }
        if (method === 'DELETE') {
          const out = await asUser(w, tx => tx.query(`delete from public.${qi(table)}${where(params, args)} returning *`, args));
          return /return=representation/.test(prefer) ? json(200, out.rows) : new Response(null, { status: 204 });
        }
      } catch (e) { return pgErr(e); }
      return json(405, { message: 'nicht unterstützt' });
    }

    // Anmeldung (sehr vereinfacht, nur für die Demo)
    async function session(uid) {
      const u = (await db.query(`select id, email, raw_user_meta_data as md from auth.users where id = $1`, [uid])).rows[0];
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.md || {}, app_metadata: { provider: 'email' }, created_at: new Date().toISOString() };
      const access_token = enc({ alg: 'none', typ: 'JWT' }) + '.' + enc({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp, iat: exp - 3600, user_metadata: u.md || {}, session_id: 'demo' }) + '.demo';
      return { access_token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'r.' + u.id + '.' + Math.random().toString(36).slice(2), user };
    }
    async function auth(method, path, params, headers, body) {
      const b = body ? JSON.parse(body) : {};
      if (path === 'token' && params.get('grant_type') === 'password') {
        const r = await db.query(`select id from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password)`, [b.email || '', b.password || '']);
        if (!r.rows.length) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', code: 'invalid_credentials', msg: 'Invalid login credentials' });
        return json(200, await session(r.rows[0].id));
      }
      if (path === 'token' && params.get('grant_type') === 'refresh_token') {
        const uid = String(b.refresh_token || '').split('.')[1];
        if (!uid) return json(400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token' });
        return json(200, await session(uid));
      }
      const w = who(headers);
      if (path === 'user' && method === 'GET') {
        if (!w.claims) return json(401, { msg: 'not logged in' });
        return json(200, (await session(w.claims.sub)).user);
      }
      if (path === 'user' && method === 'PUT') {
        if (!w.claims) return json(401, { msg: 'not logged in' });
        if (b.data) await db.query(`update auth.users set raw_user_meta_data = coalesce(raw_user_meta_data, '{}') || $2::jsonb where id = $1`, [w.claims.sub, JSON.stringify(b.data)]);
        if (b.password) await db.query(`update auth.users set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')) where id = $1`, [w.claims.sub, b.password]);
        return json(200, (await session(w.claims.sub)).user);
      }
      if (path === 'logout') return new Response(null, { status: 204 });
      return json(404, { msg: 'nicht in der Demo' });
    }

    // Speicher: Dateien bleiben im Browser
    async function storage(method, path, params, headers, body, rawBody) {
      const m = path.match(/^object\/(sign\/)?([^/]+)\/?(.*)$/);
      if (!m) return json(404, {});
      const [, sign, bucket, name] = m;
      if (sign) {
        const b = body ? JSON.parse(body) : {};
        const url = p => blobs.get(p) ? blobs.get(p).url : (opts.fileUrl ? opts.fileUrl(p) : '');
        if (b.paths) return json(200, b.paths.map(p => ({ path: p, signedURL: url(p), error: null })));
        return json(200, { signedURL: url(decodeURIComponent(name)) });
      }
      if (method === 'POST' || method === 'PUT') {
        const blob = rawBody instanceof Blob ? rawBody : rawBody instanceof FormData ? rawBody.get('') || [...rawBody.values()].find(v => v instanceof Blob) : new Blob([rawBody || '']);
        const p = decodeURIComponent(name);
        blobs.set(p, { blob, url: URL.createObjectURL(blob) });
        return json(200, { Key: bucket + '/' + p, Id: p });
      }
      if (method === 'DELETE') {
        const b = body ? JSON.parse(body) : {};
        (b.prefixes || []).forEach(p => blobs.delete(p));
        return json(200, []);
      }
      return json(404, {});
    }

    return async function demoFetch(input, init = {}) {
      const req = input instanceof Request ? input : null;
      const url = new URL(req ? req.url : String(input));
      const method = (init.method || req?.method || 'GET').toUpperCase();
      const headers = new Headers(init.headers || req?.headers || {});
      const rawBody = init.body ?? (req && method !== 'GET' && method !== 'HEAD' ? await req.clone().blob() : undefined);
      const body = typeof rawBody === 'string' ? rawBody : undefined;
      const p = url.pathname.replace(/^\/+/, '');
      try {
        if (p.startsWith('rest/v1/')) return await rest(method, p.slice(8), url.searchParams, headers, body);
        if (p.startsWith('auth/v1/')) return await auth(method, p.slice(8), url.searchParams, headers, body);
        if (p.startsWith('storage/v1/')) return await storage(method, p.slice(11), url.searchParams, headers, body, rawBody);
        if (p.startsWith('functions/v1/')) return json(200, {});
      } catch (e) { console.error('Demo-Server', e); return json(500, { message: e.message }); }
      return json(404, { message: 'Demo: unbekannte Adresse ' + p });
    };
  }
  root.ButlerPgRest = { makeFetch };
})(typeof window !== 'undefined' ? window : globalThis);
