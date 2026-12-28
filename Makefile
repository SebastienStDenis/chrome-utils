.PHONY: help setup test zip update
.DEFAULT_GOAL := help

help: ## List commands
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-16s %s\n", $$1, $$2}'

setup: update ## First-time install (one manual step in Chrome)
	@echo "In Chrome: open chrome://extensions, turn on Developer mode,"
	@echo "click 'Load unpacked' and choose the folder above."
	@if [ "$$(uname)" = Darwin ]; then open -a "Google Chrome" chrome://extensions || true; fi

test: ## Lint and run all tests
	npm ci
	npm run lint
	npx playwright install chromium
	npm test

# The version is the number of commits on main. Only the copy in dist gets it.
zip: ## Build dist/sebastiens-chrome-utils.zip
	rm -rf dist && mkdir dist && cp -R extension dist/extension
	version="1.$$(git rev-list --count "$$(git merge-base HEAD origin/main)")" && \
		sed "s/\"version\": \".*\"/\"version\": \"$$version\"/" extension/manifest.json > dist/extension/manifest.json
	cd dist/extension && zip -qr ../sebastiens-chrome-utils.zip .

update: ## Install the latest release; Chrome reloads it within 30s
	@./scripts/update.sh
