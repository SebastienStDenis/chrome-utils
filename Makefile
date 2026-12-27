.PHONY: help setup test zip update
.DEFAULT_GOAL := help

help: ## List commands
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-16s %s\n", $$1, $$2}'

setup: ## First-time install (one manual step in Chrome)
	@echo "In Chrome: open chrome://extensions, turn on Developer mode,"
	@echo "click 'Load unpacked' and choose:  $(CURDIR)/extension"
	@if [ "$$(uname)" = Darwin ]; then open -a "Google Chrome" chrome://extensions || true; fi

test: ## Lint and run all tests
	npm ci
	npm run lint
	npx playwright install chromium
	npm test

zip: ## Build dist/sebastiens-chrome-utils.zip
	rm -rf dist && mkdir dist
	cd extension && zip -qr ../dist/sebastiens-chrome-utils.zip .

update: ## Pull the latest; Chrome reloads the extension within 30s
	git pull --ff-only
