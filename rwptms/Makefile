.PHONY: up down logs db-reset fresh

up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f

db-reset:
	docker compose down -v
	docker compose up -d

fresh: db-reset
