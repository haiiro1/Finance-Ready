# Use an official Python runtime as a parent image
FROM python:3.12-slim

# Set the working directory in the container
WORKDIR /app

# Install uv
RUN pip install uv

# Install the exact versions pinned in uv.lock (an unpinned install can pull
# library releases that break the app, e.g. newer sqlmodel datetime checks).
COPY pyproject.toml uv.lock ./
RUN uv export --frozen --extra dev --no-emit-project --no-hashes -o requirements.txt \
    && uv pip install --system --no-cache -r requirements.txt

# Copy the rest of the application code
COPY . .

# Expose the port the app runs on
EXPOSE 8000

ENTRYPOINT ["sh", "entrypoint.sh"]