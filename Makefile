.PHONY: help setup test version zip update
.DEFAULT_GOAL := help

help: ## List commands
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-16s %s\n", $$1, $$2}'

setup: version ## First-time install (one manual step in Chrome)
	@echo "In Chrome: open chrome://extensions, turn on Developer mode,"
	@echo "click 'Load unpacked' and choose:  $(CURDIR)/extension"
	@if [ "$$(uname)" = Darwin ]; then open -a "Google Chrome" chrome://extensions || true; fi

test: ## Lint and run all tests
	npm ci
	npm run lint
	npx playwright install chromium
	npm test

# The version is the number of commits on main. The file isn't in git, so a
# release doesn't have to push to main.
version:
	@echo "1.$$(git rev-list --count "$$(git merge-base HEAD origin/main)")" > extension/version.txt

zip: version ## Build dist/sebastiens-chrome-utils.zip
	rm -rf dist && mkdir dist
	cd extension && zip -qr ../dist/sebastiens-chrome-utils.zip .

update: ## Pull the latest; Chrome reloads the extension within 30s
	git pull --ff-only
	@$(MAKE) --no-print-directory version
