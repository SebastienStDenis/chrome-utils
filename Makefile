.PHONY: help setup test zip update release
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

release: ## Publish a version: make release VERSION=0.5.0
	@echo "$(VERSION)" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$$' || { echo "Usage: make release VERSION=0.5.0"; exit 1; }
	@[ "$$(git branch --show-current)" = main ] || { echo "Switch to main first."; exit 1; }
	@[ -z "$$(git status --porcelain)" ] || { echo "Commit or stash your changes first."; exit 1; }
	git pull --ff-only
	sed -i.bak 's/"version": "[^"]*"/"version": "$(VERSION)"/' extension/manifest.json && rm extension/manifest.json.bak
	git commit -m "Release $(VERSION)" extension/manifest.json
	git push
