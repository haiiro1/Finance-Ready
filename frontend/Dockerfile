FROM node:22-alpine AS base

WORKDIR /app

RUN corepack enable
RUN corepack prepare pnpm@11.1.2 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/shell/package.json ./apps/shell/
COPY packages/ui-kit/package.json ./packages/ui-kit/

RUN pnpm fetch
RUN pnpm install -r --offline --frozen-lockfile

COPY . .

# Las variables VITE_* se incrustan en el bundle durante el build, no en runtime.
ARG VITE_API_URL
ARG VITE_SITE_URL
ARG VITE_ANALYTICS_SCRIPT_URL
ARG VITE_ANALYTICS_DOMAIN
ARG VITE_CSRF_COOKIE_NAME=finance_ready_csrf
ENV VITE_API_URL=$VITE_API_URL \
    VITE_SITE_URL=$VITE_SITE_URL \
    VITE_ANALYTICS_SCRIPT_URL=$VITE_ANALYTICS_SCRIPT_URL \
    VITE_ANALYTICS_DOMAIN=$VITE_ANALYTICS_DOMAIN \
    VITE_CSRF_COOKIE_NAME=$VITE_CSRF_COOKIE_NAME

RUN pnpm --filter shell build

FROM nginx:stable-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=base /app/apps/shell/dist /usr/share/nginx/html

EXPOSE 5173

CMD ["nginx", "-g", "daemon off;"]