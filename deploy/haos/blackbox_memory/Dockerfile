FROM python:3.12.16-slim-bookworm
WORKDIR /opt/blackbox
COPY blackbox /opt/blackbox/blackbox
COPY run.py /opt/blackbox/run.py
EXPOSE 18764
CMD ["python", "-IBu", "run.py"]
