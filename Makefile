# qBittorrent WebUI Makefile

# Load .env file if it exists (silently)
ifneq (,$(wildcard .env))
    include .env
    export
endif

# Windows compatibility: run recipes through Git Bash so POSIX tools work
ifeq ($(OS),Windows_NT)
	GIT_BASH ?= C:/Progra~1/Git/bin/bash.exe
	override SHELL := $(GIT_BASH)
	override MAKESHELL := $(SHELL)
	.SHELLFLAGS := -lc
endif

# Variables
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "dev")
GIT_COMMIT := $(shell git rev-parse HEAD 2> /dev/null)
GIT_TAG := $(shell git describe --abbrev=0 --tags)
BUILD_DATE := $(shell date -u +"%Y-%m-%dT%H:%M:%SZ")
BINARY_NAME = qui$(if $(filter Windows_NT,$(OS)),.exe)
BUILD_DIR = build
WEB_DIR = web
INTERNAL_WEB_DIR = internal/web

# Go build flags
LDFLAGS = -ldflags "-X github.com/autobrr/qui/internal/buildinfo.Version=$(VERSION) -X github.com/autobrr/qui/internal/buildinfo.Commit=$(GIT_COMMIT) -X github.com/autobrr/qui/internal/buildinfo.Date=$(BUILD_DATE)"

.PHONY: all build frontend backend dev dev-backend dev-frontend dev-expose clean test test-postgres test-frontend test-frontend-changed help lint lint-go lint-web lint-full lint-deadcode lint-ratchet lint-version typecheck-frontend check-i18n check-feature-map lint-json lint-fix fmt gofix-changed gofix-check-changed check-mojibake generate precommit prepush deps docs-dev docs-build mutation mutation-go mutation-web bench-compare

# Default target
all: build

# Build both frontend and backend
build: frontend backend

build/docker:
	@echo "Building docker image..."
	docker build -t ghcr.io/autobrr/qui:dev -f distrib/docker/Dockerfile . --build-arg GIT_TAG=$(GIT_TAG) --build-arg GIT_COMMIT=$(GIT_COMMIT) --build-arg BUILD_DATE=$(BUILD_DATE) --build-arg VERSION=$(VERSION)

build/dockerx:
	docker buildx build -t ghcr.io/autobrr/qui:dev -f distrib/docker/Dockerfile . --build-arg GIT_TAG=$(GIT_TAG) --build-arg GIT_COMMIT=$(GIT_COMMIT) --build-arg BUILD_DATE=$(BUILD_DATE) --build-arg VERSION=$(VERSION) --platform=linux/amd64,linux/arm64 --pull --load

# Build frontend
frontend:
	@echo "Building frontend..."
	cd $(WEB_DIR) && pnpm install && pnpm build
	@echo "Copying frontend assets..."
	rm -rf $(INTERNAL_WEB_DIR)/dist
	cp -r $(WEB_DIR)/dist $(INTERNAL_WEB_DIR)/

# Build backend
backend:
	@echo "Building backend..."
	go build $(LDFLAGS) -o $(BINARY_NAME) ./cmd/qui

# Development mode - run both frontend and backend
dev:
	@echo "Starting development mode..."
	@make -j 2 dev-backend dev-frontend

# Run backend with hot reload (requires air)
dev-backend:
	@echo "Starting backend development server..."
	air -c .air.toml

# Run frontend development server
dev-frontend:
	@echo "Starting frontend development server..."
	cd $(WEB_DIR) && pnpm dev

# Development mode with frontend exposed on 0.0.0.0
dev-expose:
	@echo "Starting development mode with frontend exposed on 0.0.0.0..."
	@make -j 2 dev-backend dev-frontend-expose

# Run frontend development server exposed on 0.0.0.0
dev-frontend-expose:
	@echo "Starting frontend development server (exposed on 0.0.0.0)..."
	cd $(WEB_DIR) && pnpm dev --host

# Clean build artifacts
clean:
	@echo "Cleaning..."
	rm -rf $(WEB_DIR)/dist $(INTERNAL_WEB_DIR)/dist $(BINARY_NAME) $(BUILD_DIR)

# Run tests
test:
	@echo "Running tests..."
	go test -count=1 -v ./...

# Run Postgres integration tests with a temporary server.
test-postgres:
	go run ./internal/testutil/postgres

# Run frontend tests (vitest)
test-frontend:
	@echo "Running frontend tests..."
	cd $(WEB_DIR) && pnpm test

test-frontend-changed:
	@base=$$(git merge-base origin/develop HEAD 2>/dev/null || true); \
		if [ -z "$$base" ]; then \
			$(MAKE) test-frontend; \
			exit; \
		fi; \
		roots=$$(git ls-tree --name-only HEAD | grep -vx '$(WEB_DIR)' | paste -sd'|' -); \
		read_by_web=$$(grep -rhoE "(\.\./)+($$roots)(/[A-Za-z0-9_./-]*)?" $(WEB_DIR)/src | sed -E 's#^(\.\./)+##' | sort -u | paste -sd'|' -); \
		changed=$$({ git diff --name-only "$$base"; git ls-files --others --exclude-standard; } | grep -E "^($(WEB_DIR)/|$$read_by_web)" | sort -u || true); \
		if [ -z "$$changed" ]; then \
			echo "No changed file under $(WEB_DIR)/ and none that $(WEB_DIR)/src reads, skipping the frontend tests."; \
			exit 0; \
		fi; \
		outside=$$(printf '%s\n' "$$changed" | grep -v '^$(WEB_DIR)/src/' || true); \
		if [ -n "$$outside" ]; then \
			echo "Running the whole frontend suite, because the branch changes files outside $(WEB_DIR)/src that the frontend reads:"; \
			printf '  %s\n' $$outside; \
			$(MAKE) test-frontend; \
			exit; \
		fi; \
		echo "Running the frontend tests of the changed files under $(WEB_DIR)/src..."; \
		cd $(WEB_DIR) && pnpm exec vitest related --run --passWithNoTests $$(printf '%s\n' "$$changed" | sed 's#^$(WEB_DIR)/##')

# Validate OpenAPI specification
test-openapi:
	@echo "Validating OpenAPI specification..."
	go test -count=1 -v ./internal/web/swagger

# Mutation testing of the source that this branch changes against MUTATION_BASE.
# A report, not a gate: some surviving mutants change no behaviour.
MUTATION_BASE ?= origin/develop
MUTATION_DIR ?= $(or $(XDG_CACHE_HOME),$(HOME)/.cache)/qui-mutation
MUTATION_REPORT ?=

mutation: mutation-go mutation-web

# Each run gets its own worktree of HEAD under MUTATION_DIR, so commit first.
# The worktree goes away when the run ends, also on Ctrl-C.
MUTATION_WORKTREE = mkdir -p "$(abspath $(MUTATION_DIR))" && \
	run=$$(mktemp -d "$(abspath $(MUTATION_DIR))/run.XXXXXX") && \
	trap 'cd "$(CURDIR)"; git worktree remove --force "$$run/wt" 2>/dev/null; rm -rf "$$run"' EXIT && \
	trap 'exit 130' INT TERM && \
	git worktree add --quiet --detach "$$run/wt" HEAD

# gremlins copies the whole module once per worker, and the worktree has no
# node_modules or build output. --diff matches files only when gremlins runs
# on the module root, so its coverage run tests every package. Only the tests
# of a package count for its mutants, so a Go overlay hides the test files of
# each package without a changed source file from that run. The overlay names
# files of the worktree, and the mutants run in copies, so it changes no
# mutant run. gremlins reads each diff hunk as one block of added lines, so
# git must write the diff with no context lines.
mutation-go:
	@git diff --quiet --diff-filter=d --merge-base $(MUTATION_BASE) HEAD -- '*.go' ':!*_test.go'; \
		case $$? in 0) echo "No committed Go source changes against $(MUTATION_BASE)."; exit 0;; 1) ;; *) exit 1;; esac; \
		$(MUTATION_WORKTREE) || exit 1; \
		mkdir "$$run/tmp"; \
		git -c core.quotePath=false diff --name-only --diff-filter=d --merge-base $(MUTATION_BASE) HEAD -- '*.go' ':!*_test.go' > "$$run/changed"; \
		git -c core.quotePath=false ls-files -- '*_test.go' | awk -v root="$$run/wt/" ' \
			function dir(file) { return sub(/\/[^\/]*$$/, "", file) ? file : "." } \
			BEGIN { printf "{\"Replace\": {" } \
			FNR == NR { keep[dir($$0)]; next } \
			!(dir($$0) in keep) { printf "%s\"%s%s\": \"\"", sep, root, $$0; sep = ", " } \
			END { print "}}" }' "$$run/changed" - > "$$run/overlay.json"; \
		cd "$$run/wt" && GOFLAGS="-count=1 '-overlay=$$run/overlay.json'" TMPDIR="$$run/tmp" \
			GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=diff.context GIT_CONFIG_VALUE_0=0 \
			go run github.com/go-gremlins/gremlins/cmd/gremlins@v0.6.0 unleash \
			--diff $(MUTATION_BASE) --timeout-coefficient 3 --output-statuses lctk \
			$(if $(MUTATION_REPORT),--output "$(abspath $(MUTATION_REPORT))") .

# Stryker changes the files in place, because a test imports a Go file from
# outside web/. The worktree keeps those changes out of the main checkout.
mutation-web:
	@changed=$$(git diff --name-only --diff-filter=d --merge-base $(MUTATION_BASE) HEAD -- '$(WEB_DIR)/src/*.ts' ':!*.test.ts' ':!*.d.ts') || exit 1; \
		files=$$(printf '%s\n' "$$changed" | sed 's|^$(WEB_DIR)/||' | paste -sd, -); \
		if [ -z "$$files" ]; then echo "No committed TypeScript source changes against $(MUTATION_BASE)."; exit 0; fi; \
		$(MUTATION_WORKTREE) || exit 1; \
		cd "$$run/wt/$(WEB_DIR)" && pnpm install --frozen-lockfile --prefer-offline --silent && \
			pnpm exec stryker run --mutate "$$files"

BENCH_BASE ?= origin/develop

bench-compare:
	@go run ./scripts/benchcompare compare -base $(BENCH_BASE) -runs internal/qbittorrent.BenchmarkFilteredList=20

CHANGED_FILES = { base=$$(git merge-base origin/develop HEAD 2>/dev/null || echo HEAD); git diff --name-only --diff-filter=d "$$base"; git ls-files --others --exclude-standard; } | sort -u
CHANGED_GO_FIX_FILES = $(CHANGED_FILES) | grep '\.go$$' | grep -v '^scripts/arrcapture/' || true

# Format the files changed since the origin/develop merge base (fast, for iteration)
fmt:
	@echo "Formatting changed Go code..."
	@gofiles=$$($(CHANGED_FILES) | grep '\.go$$' || true); \
		if [ -n "$$gofiles" ]; then echo "$$gofiles" | xargs gofmt -w; fi
	@echo "Formatting changed frontend code..."
	@webfiles=$$($(CHANGED_FILES) | grep '^$(WEB_DIR)/' | sed 's|^$(WEB_DIR)/||' | grep -E '\.(ts|tsx|js|jsx|mjs)$$' || true); \
		if [ -n "$$webfiles" ]; then cd $(WEB_DIR) && echo "$$webfiles" | xargs pnpm eslint --fix; fi

# Apply go fix to changed Go files only
gofix-changed:
	@echo "Running go fix on changed Go files..."
	@gofiles=$$($(CHANGED_GO_FIX_FILES)); \
		if [ -z "$$gofiles" ]; then \
			echo "No changed Go files for go fix."; \
			exit 0; \
		fi; \
		gopkgs=$$(printf '%s\n' "$$gofiles" | xargs -n 1 dirname | sort -u); \
		printf '%s\n' "$$gopkgs" | while IFS= read -r pkg; do \
			[ -n "$$pkg" ] || continue; \
			go fix "./$$pkg" || true; \
		done; \
		tmp=$$(mktemp); \
		printf '%s\n' "$$gopkgs" | while IFS= read -r pkg; do \
			[ -n "$$pkg" ] || continue; \
			go fix -diff "./$$pkg" >> "$$tmp" || true; \
		done; \
		if [ -s "$$tmp" ]; then \
			echo "go fix left pending changes for changed Go files:"; \
			cat "$$tmp"; \
			rm -f "$$tmp"; \
			echo "Re-run 'make gofix-changed'."; \
			exit 1; \
		fi; \
		rm -f "$$tmp"; \
		echo "go fix applied."

# Check go fix drift on changed Go files only (for CI/pre-commit)
gofix-check-changed:
	@echo "Checking go fix drift on changed Go files..."
	@tmp=$$(mktemp); \
		gofiles=$$($(CHANGED_GO_FIX_FILES)); \
		if [ -z "$$gofiles" ]; then \
			rm -f "$$tmp"; \
			echo "No changed Go files for go fix check."; \
			exit 0; \
		fi; \
		gopkgs=$$(printf '%s\n' "$$gofiles" | xargs -n 1 dirname | sort -u); \
		printf '%s\n' "$$gopkgs" | while IFS= read -r pkg; do \
			[ -n "$$pkg" ] || continue; \
			go fix -diff "./$$pkg" >> "$$tmp" || true; \
		done; \
		if [ -s "$$tmp" ]; then \
			echo "go fix changes required for changed Go files:"; \
			cat "$$tmp"; \
			rm -f "$$tmp"; \
			echo "Run 'make gofix-changed'."; \
			exit 1; \
		fi; \
		rm -f "$$tmp"; \
		echo "go fix check clean."

# Fail on mojibake: UTF-8 text that an editor read as cp1252 and saved again.
# Example: an em dash becomes "â€”" (PR #3082). Each UTF-8 lead byte becomes a
# lead character, and each continuation byte becomes a character from
# MOJIBAKE_CONT. The pattern requires the full count of continuation characters
# for each lead (1, 2 or 3), so real text such as Czech "íž" does not match.
# It is an alternation, so it matches the same bytes in every locale.
# The last seven entries of MOJIBAKE_CONT are invisible: a non-breaking space
# (U+00A0), a soft hyphen (U+00AD), and the C1 controls U+0081, U+008D, U+008F,
# U+0090 and U+009D. Windows decodes the five bytes that cp1252 leaves undefined
# to these controls.
# MOJIBAKE_LEAD2 holds only the leads for Latin-1, Latin Extended-A, Greek and
# Cyrillic. The other 2-byte leads are real letters such as "ß" and "É", and
# real text such as "Spaß…" would match.
# The Makefile holds the pattern, so it is excluded, together with the lockfiles.
MOJIBAKE_CONT = (€|‚|ƒ|„|…|†|‡|ˆ|‰|Š|‹|Œ|Ž|‘|’|“|”|•|–|—|˜|™|š|›|œ|ž|Ÿ|¡|¢|£|¤|¥|¦|§|¨|©|ª|«|¬|®|¯|°|±|²|³|´|µ|¶|·|¸|¹|º|»|¼|½|¾|¿| |­|||||)
MOJIBAKE_LEAD2 = (Â|Ã|Ä|Å|Î|Ï|Ð|Ñ)
MOJIBAKE_LEAD3 = (à|á|â|ã|ä|å|æ|ç|è|é|ê|ë|ì|í|î|ï)
MOJIBAKE_LEAD4 = (ð|ñ|ò|ó|ô)
MOJIBAKE_RE = $(MOJIBAKE_LEAD2)$(MOJIBAKE_CONT)|$(MOJIBAKE_LEAD3)$(MOJIBAKE_CONT)$(MOJIBAKE_CONT)|$(MOJIBAKE_LEAD4)$(MOJIBAKE_CONT)$(MOJIBAKE_CONT)$(MOJIBAKE_CONT)

check-mojibake:
	@if git grep --untracked -nIE '$(MOJIBAKE_RE)' -- . ':!*pnpm-lock.yaml' ':!go.sum' ':!Makefile'; then \
		echo "Mojibake found. Restore the original UTF-8 characters."; \
		exit 1; \
	fi

# Write the generated files: the automation rule JSON reference in the docs, the query builder field table, and the API key area table
generate:
	go run ./internal/automationsgen

# Local pre-commit gate: mojibake check, generated files, fmt and gofix on changed files, lint, the frontend type and i18n checks, then the frontend tests when the branch changes web/ or internal/
precommit: check-mojibake generate fmt gofix-changed lint lint-ratchet typecheck-frontend check-i18n check-feature-map test-frontend-changed
	@echo "Pre-commit checks passed."

# The checks before a push, picked from the files that the branch changes: the Go part, the web part, or only the docs, script, and workflow checks
prepush:
	@sh scripts/prepush.sh

# Warn when the local golangci-lint is not the version that CI pins, because lint and lint-ratchet can then find problems that CI does not
lint-version:
	@pin=$$(sed -n 's/^ *version: \(v[0-9.]*\)$$/\1/p' .github/workflows/lint.yml | head -1); \
	have=v$$(golangci-lint version --short 2>/dev/null); \
	if [ -n "$$pin" ] && [ "$$have" != "$$pin" ]; then \
		echo "warning: golangci-lint is $$have, but CI pins $$pin. lint and lint-ratchet can find problems that CI does not."; \
	fi

# Lint new Go issues since the origin/develop merge-base, then all frontend files
lint: lint-go lint-web

lint-go: lint-version
	@echo "Linting changed Go code..."
	golangci-lint run --new-from-merge-base=origin/develop --timeout=5m
	@echo "Finding unused Go code in the whole repo..."
	golangci-lint run --enable-only=unused --timeout=5m ./...

lint-web:
	@echo "Linting frontend..."
	cd $(WEB_DIR) && pnpm lint
	@echo "Finding unused frontend files, exports, and dependencies..."
	cd $(WEB_DIR) && pnpm check:unused

# Full lint (entire codebase - use before commits/PRs)
lint-full:
	@echo "Linting entire Go codebase..."
	golangci-lint run --timeout=10m
	$(MAKE) lint-deadcode
	$(MAKE) lint-web

lint-deadcode:
	@echo "Finding Go functions that no main package or test reaches on Linux and Windows..."
	go run ./scripts/deadcode

# Type-check the frontend with the command that the frontend build runs first
typecheck-frontend:
	@echo "Type-checking frontend..."
	cd $(WEB_DIR) && pnpm exec tsc -b

# The i18n checks that lint.yml runs in CI
check-i18n:
	@echo "Checking i18n..."
	cd $(WEB_DIR) && pnpm check:i18n

check-feature-map:
	@echo "Checking the feature map..."
	cd $(WEB_DIR) && pnpm check:feature-map --base "$$(git merge-base origin/develop HEAD || echo origin/develop)"

# Hold the linters in scripts/ratchet/golangci.yml to their shrink-only allowlist
lint-ratchet: lint-version
	go run ./scripts/ratchet -lower -base "$$(git merge-base origin/develop HEAD || echo origin/develop)"

# Lint with JSON output (for AI agent consumption)
lint-json:
	@echo "Generating lint report..."
	golangci-lint run --new-from-merge-base=origin/develop --output.json.path=./lint-report.json --timeout=5m || true
	@echo "Lint report saved to lint-report.json"

# Lint with auto-fix where possible
lint-fix:
	@echo "Running linters with auto-fix..."
	golangci-lint run --fix --timeout=10m
	cd $(WEB_DIR) && pnpm lint --fix

# Install development dependencies
deps:
	@echo "Installing development dependencies..."
	go mod download
	cd $(WEB_DIR) && pnpm install

# Demo build of the frontend for the landing page (documentation/static/demo)
docs-demo:
	@echo "Building the landing page demo..."
	cd $(WEB_DIR) && pnpm install && pnpm build:demo
	rm -rf documentation/static/demo && cp -r $(WEB_DIR)/dist-demo documentation/static/demo

# Documentation development server
docs-dev: docs-demo
	@echo "Starting documentation development server..."
	cd documentation && pnpm start

# Build documentation
docs-build: docs-demo
	@echo "Building documentation..."
	cd documentation && pnpm build

# Help
help:
	@echo "Available targets:"
	@echo ""
	@echo "Build:"
	@echo "  make build          - Build both frontend and backend"
	@echo "  make frontend       - Build frontend only"
	@echo "  make backend        - Build backend only"
	@echo "  make build/docker   - Build Docker image"
	@echo ""
	@echo "Development:"
	@echo "  make dev            - Run development servers (air + pnpm dev)"
	@echo "  make dev-backend    - Run backend with hot reload"
	@echo "  make dev-frontend   - Run frontend development server"
	@echo "  make dev-expose     - Run frontend dev server exposed on 0.0.0.0"
	@echo ""
	@echo "Testing:"
	@echo "  make test           - Run all Go tests with race detection"
	@echo "  make test-postgres  - Run Postgres integration tests with a temporary server"
	@echo "  make test-frontend  - Run frontend vitest suite"
	@echo "  make test-frontend-changed - Run the vitest tests of the changed web/src files, or the whole suite when the branch changes another file that the frontend reads"
	@echo "  make test-openapi   - Validate OpenAPI specification"
	@echo "  make mutation       - Mutation test changed Go lines and TypeScript files (MUTATION_BASE=origin/develop)"
	@echo "  make bench-compare  - Compare the Go benchmarks that the branch touches with the merge base (BENCH_BASE=origin/develop)"
	@echo ""
	@echo "Linting:"
	@echo "  make lint           - Lint changed files only (fast, for iteration)"
	@echo "  make lint-go        - The Go half of make lint"
	@echo "  make lint-web       - The frontend half of make lint"
	@echo "  make lint-full      - Lint entire codebase"
	@echo "  make lint-deadcode  - Find Go functions that no main package or test reaches on Linux and Windows"
	@echo "  make lint-ratchet   - Lower the lint ratchet allowlist, and check that it only shrinks"
	@echo "  make lint-json      - Generate JSON lint report for AI agents"
	@echo "  make lint-fix       - Auto-fix linting issues where possible"
	@echo ""
	@echo "Formatting:"
	@echo "  make fmt            - Format changed files only (fast, for iteration)"
	@echo "  make gofix-changed  - Apply go fix to changed Go files only"
	@echo "  make gofix-check-changed - Check go fix drift on changed Go files only"
	@echo "  make generate       - Write generated files (automation rule JSON reference, query builder fields, API key areas)"
	@echo "  make precommit      - Run local pre-commit gate (generate + fmt + gofix + lint + lint-ratchet + frontend type and i18n checks + frontend tests of the changed files)"
	@echo "  make prepush        - Run the checks before a push, picked from the changed files: the Go part, the web part, or only the docs, workflow, and script checks"
	@echo ""
	@echo "Documentation:"
	@echo "  make docs-dev       - Run documentation development server"
	@echo "  make docs-build     - Build documentation for production"
	@echo ""
	@echo "Other:"
	@echo "  make clean          - Clean build artifacts"
	@echo "  make deps           - Install dependencies"
	@echo "  make help           - Show this help message"
