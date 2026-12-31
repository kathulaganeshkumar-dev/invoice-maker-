// src/server/middleware/authMiddleware.ts - Server-Side Session Authentication & Granular RBAC Enforcement
import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/authService';
import { AppModuleKey, AuthenticatedEmployee, PermissionAction } from '../../shared/types';

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedEmployee;
      authToken?: string;
    }
  }
}

const QUERY_TOKEN_ALLOWED_PATTERNS: RegExp[] = [
  /^\/(api\/)?realtime-sync$/,
  /^\/(api\/)?dev-reload$/,
  /^\/(api\/)?system\/diagnostics$/,
  /^\/(api\/)?system\/update-bundle$/,
  /^\/(api\/)?companies\/[^/]+\/invoices\/[^/]+\/pdf$/,
  /^\/(api\/)?companies\/[^/]+\/quotations\/[^/]+\/pdf$/,
  /^\/(api\/)?(companies\/[^/]+\/)?quotations\/calibration-pdf$/,
  /^\/(api\/)?companies\/[^/]+\/reports\/(gstr1-excel|gstr1-json|tally-gstr1|tally-gstr2|tally-gstr3b)$/,
  /^\/(api\/)?companies\/[^/]+\/activity\/export-csv$/,
  /^\/(api\/)?companies\/[^/]+\/letterheads\/[^/]+\/file$/,
  /^\/(api\/)?companies\/[^/]+\/export\/[^/]+$/,
  /^\/(api\/)?export\/template\/[^/]+$/,
  /^\/(api\/)?backups\/[^/]+\/download$/,
];

export function isQueryTokenAllowedPath(req: Request): boolean {
  const fullPath = `${req.baseUrl || ''}${req.path || ''}`.replace(/\/+$/, '') || '/';
  return QUERY_TOKEN_ALLOWED_PATTERNS.some((re) => re.test(fullPath));
}

export function extractBearerToken(req: Request): string {
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  // Allow query token ONLY on explicit GET download / PDF / SSE / template / file-preview endpoints
  if (req.method === 'GET' && typeof req.query?.token === 'string' && isQueryTokenAllowedPath(req)) {
    return req.query.token.trim();
  }
  return '';
}

export function createAuthMiddleware(authService: AuthService) {
  const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const token = extractBearerToken(req);
      if (!token) {
        return res.status(401).json({
          error: 'Authentication required. Please log in with your employee credentials.',
          code: 'AUTH_REQUIRED',
        });
      }
      const user = await authService.validateSessionToken(token);
      if (!user) {
        return res.status(401).json({
          error: 'Your session has expired or been revoked. Please log in again.',
          code: 'SESSION_INVALID',
        });
      }
      req.authUser = user;
      req.authToken = token;
      return next();
    } catch (err: any) {
      return res.status(401).json({
        error: err?.message || 'Authentication failed.',
        code: 'AUTH_FAILED',
      });
    }
  };

  const requirePermission = (modules: AppModuleKey | AppModuleKey[], action: PermissionAction) => {
    const modList = Array.isArray(modules) ? modules : [modules];
    return (req: Request, res: Response, next: NextFunction) => {
      const user = req.authUser;
      if (!user) {
        return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
      }
      if (user.isCentralHost || user.isAdmin) {
        return next();
      }
      const allowed = modList.some((m) => Boolean(user.permissions?.[m]?.[action]));
      if (!allowed) {
        return res.status(403).json({
          error: `Access denied: missing "${action}" permission for ${modList.join(' / ')}.`,
          code: 'FORBIDDEN',
        });
      }
      return next();
    };
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    }
    if (!user.isCentralHost && !user.isAdmin && !user.permissions?.employees?.admin) {
      return res.status(403).json({
        error: 'Administrator privileges are required for this operation.',
        code: 'ADMIN_REQUIRED',
      });
    }
    return next();
  };

  return {
    requireAuth,
    requirePermission,
    requireAdmin,
  };
}
