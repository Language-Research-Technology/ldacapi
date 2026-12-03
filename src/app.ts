import cors from '@fastify/cors';
import fastifySensible from '@fastify/sensible';
import type { SearchBackend, StorageBackend } from 'arocapi';
import arocapi, { AllVisibleEntityFilter, AllVisibleSearchFilter, errorHandler, notFoundHandler } from 'arocapi';
import { EntityMetaMetadata } from 'arocapi/storage/entity-meta';
import Fastify, { type FastifyPluginAsync } from 'fastify';
import pkg from '../package.json' with { type: 'json' };
import { ADMIN_PATH, adminClient } from './admin/client.ts';
import { adminPages } from './admin/plugin.ts';
import { access, isAuthenticated } from './auth.ts';
import { config } from './configuration.ts';
import { memberOfFileTransformer } from './files.ts';
import type { IndexQueue } from './index-queue/index-queue.ts';
import { logger } from './logger.ts';
import { oidcProvider } from './oidc/provider.ts';
import { oniEntityTransformer } from './oni.ts';
import { prisma } from './prisma.ts';

type AppDeps = {
  search: SearchBackend;
  storage: StorageBackend['content'];
  indexQueue: IndexQueue;
};

const huexolotl: FastifyPluginAsync = async (fastify) => {
  fastify.get('/version', async () => ({ version: pkg.version }));
};

export function buildApp({ search, storage, indexQueue }: AppDeps) {
  const fastify = Fastify({
    loggerInstance: logger,
    routerOptions: {
      maxParamLength: config.maxParamLength,
    },
    trustProxy: true, // Runs behind a reverse proxy, which must set the X-Forwarded-* headers
  });

  fastify.setErrorHandler(errorHandler);
  fastify.setNotFoundHandler(notFoundHandler);
  fastify.register(fastifySensible);
  fastify.register(
    async (api) => {
      // Here rather than at the root, to keep CORS headers off /oauth and /admin
      api.register(cors, { origin: '*', methods: ['GET', 'HEAD', 'POST'], maxAge: 2 * 60 * 60 });
      api.register(arocapi, {
        prisma,
        search,
        access,
        isAuthenticated,
        entityVisibilityFilter: AllVisibleEntityFilter,
        searchVisibilityFilter: AllVisibleSearchFilter,
        entityTransformers: [oniEntityTransformer(prisma)],
        fileTransformers: [memberOfFileTransformer(prisma)],
        storage: { metadata: EntityMetaMetadata(), content: storage },
      });
      api.register(huexolotl);
    },
    { prefix: config.prefix },
  );
  const { auth, adminOrigin } = config;
  if (auth) {
    const clients = adminOrigin ? [...auth.clients, adminClient(auth, adminOrigin)] : auth.clients;
    fastify.register(oidcProvider, { auth: { ...auth, clients } });
  }
  if (auth && adminOrigin) {
    fastify.register(adminPages, { prefix: ADMIN_PATH, auth, origin: adminOrigin, adminUsers: config.adminUsers, indexQueue });
    // Nothing but the admin pages answers on the admin origin, so no crate file can run script there
    const adminHost = new URL(adminOrigin).host;
    fastify.addHook('onRequest', async (request, reply) => {
      if (request.headers.host === adminHost && request.routeOptions.url && !request.routeOptions.url.startsWith(ADMIN_PATH)) {
        return reply.callNotFound();
      }
    });
  } else {
    fastify.log.warn(
      auth
        ? 'The admin pages are off because ADMIN_ORIGIN is not set'
        : 'The admin pages are off because sign-in is off; set OIDC_UPSTREAM_ISSUER to turn them on',
    );
  }

  return fastify;
}
