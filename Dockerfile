FROM python:3.12-slim
WORKDIR /app
COPY server.py intelligence.py analytics.py seed_demo.py index.html app.js parser.js i18n.js scenarios.js styles.css ./
ENV DATA_DIR=/data PORT=8000 HOST=0.0.0.0
EXPOSE 8000
CMD ["python", "server.py"]
