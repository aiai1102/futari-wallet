import {noStore} from '../lib/bank.js';
import {
  accessToken, allowlistedUser, authFetch, isSameOriginJSON, jwtCandidate,
  normalizeUsername, setSessionCookie, statementEditConfig, validatedBody
} from '../lib/statement-edit-auth.js';

export default async function statementEditSession(req, res) {
  noStore(res);
  if (!['GET','POST'].includes(req.method)) {
    res.setHeader('Allow','GET, POST');
    return res.status(405).json({error:'Method not allowed'});
  }
  const config = statementEditConfig();
  if (!config) return req.method === 'GET'
    ? res.status(200).json({authenticated:false,enabled:false})
    : res.status(503).json({error:'Statement editing unavailable'});
  if (req.method === 'POST' && !isSameOriginJSON(req, config))
    return res.status(403).json({error:'Invalid origin'});
  try {
    if (req.method === 'GET') {
      return res.status(200).json({authenticated:Boolean(await allowlistedUser(config, accessToken(req)))});
    }
    const action = req.body?.action;
    const fields = action === 'login' ? ['action','username','password'] : action === 'logout' ? ['action'] : null;
    const body = fields && validatedBody(req, fields, 2048);
    if (!body) return res.status(400).json({error:'Invalid request'});
    if (action === 'logout') {
      // The refresh token is never stored; clearing the cookie logs this browser out.
      setSessionCookie(res);
      return res.status(200).json({authenticated:false});
    }
    const member = config.usernames.get(normalizeUsername(body.username));
    if (!member || typeof body.password !== 'string' || !body.password || body.password.length > 256)
      return res.status(401).json({error:'Sign-in failed'});
    const session = await authFetch(config, '/token?grant_type=password', {
      method:'POST',body:{email:member.email,password:body.password}
    });
    const access = session?.access_token;
    if (!jwtCandidate(access) || !Number.isInteger(session.expires_in) || session.expires_in <= 0 ||
        (await allowlistedUser(config, access))?.id !== member.id)
      return res.status(401).json({error:'Sign-in failed'});
    setSessionCookie(res, access, Math.min(session.expires_in, 900));
    return res.status(200).json({authenticated:true});
  } catch {
    return res.status(503).json({error:'Sign-in unavailable'});
  }
}
