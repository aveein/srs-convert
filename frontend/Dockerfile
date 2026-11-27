FROM node:24-alpine
WORKDIR /app
COPY .npmrc .npmrc
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
RUN npm ci
COPY backend ./backend
COPY frontend ./frontend
# Next.js fixes the /api rewrite target at build time, so the backend address is a build argument.
ARG BACKEND_INTERNAL_URL=http://backend:3001/api
ENV BACKEND_INTERNAL_URL=$BACKEND_INTERNAL_URL
RUN npm run build --workspace frontend
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "run", "start", "--workspace", "frontend"]
