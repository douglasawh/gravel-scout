FROM docker.io/library/python:3.13-alpine
WORKDIR /site
COPY web/ ./
USER 65534:65534
EXPOSE 8080
CMD ["python", "-m", "http.server", "8080", "--bind", "0.0.0.0"]
