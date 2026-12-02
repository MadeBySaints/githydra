FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -o /gs-license .

FROM alpine:3.22
RUN adduser -D -u 10001 app && mkdir /data && chown app /data
COPY --from=build /gs-license /usr/local/bin/gs-license
USER app
VOLUME /data
EXPOSE 8030
CMD ["gs-license"]
