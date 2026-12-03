import {
  Injectable,
  ConflictException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';

import * as bcrypt from 'bcrypt';
import { Prisma, User } from '@prisma/client';

import { CreateUserDto } from './dto/create-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

import { PrismaService } from '../../core/databases/prisma.service';

@Injectable()
export class UsersService {
  constructor(private readonly prismaService: PrismaService) {}

  async createUser(userData: CreateUserDto) {
    const existingUser = await this.findByEmail(userData.email);
    if (existingUser) {
      throw new ConflictException('El correo electrónico ya está registrado');
    }

    const hash = await bcrypt.hash(userData.password, 12);

    const user = await this.prismaService.user.create({
      data: {
        name: userData.name,
        email: userData.email,
        image: userData.image,
        password: hash,
        birthDate: new Date(userData.birthDate),
      },
      omit: {
        password: true,
      },
    });

    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.prismaService.user.findUnique({
      where: { email },
    });
  }

  async findPatients() {
    return this.prismaService.user.findMany({
      where: {
        role: 'Paciente',
        active: true,
      },
      omit: {
        password: true,
      },
    });
  }

  async updateProfile(userId: string, userData: UpdateProfileDto) {
    const data: Prisma.UserUpdateInput = {};

    // Validar que exista al menos un campo para actualizar
    if (
      userData.name === undefined &&
      userData.email === undefined &&
      userData.birthDate === undefined
    ) {
      throw new BadRequestException(
        'Debes proporcionar al menos un dato para actualizar',
      );
    }

    // Actualizar nombre
    if (userData.name !== undefined) {
      const name = userData.name.trim();

      if (name.length < 2) {
        throw new BadRequestException(
          'El nombre debe tener al menos 2 caracteres',
        );
      }

      data.name = name;
    }

    // Actualizar correo electrónico
    if (userData.email !== undefined) {
      const email = userData.email.trim().toLowerCase();

      const existingUser = await this.prismaService.user.findUnique({
        where: { email },
      });

      if (existingUser && existingUser.id !== userId) {
        throw new ConflictException(
          'El correo electrónico ya está registrado',
        );
      }

      data.email = email;
    }

    // Actualizar fecha de nacimiento
    if (userData.birthDate !== undefined) {
      data.birthDate = new Date(userData.birthDate);
    }

    try {
      const updatedUser = await this.prismaService.user.update({
        where: { id: userId },
        data,
        select: {
          id: true,
          name: true,
          email: true,
          image: true,
          role: true,
          birthDate: true,
        },
      });

      return updatedUser;
    } catch (error) {
      // Protección adicional ante una actualización simultánea
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'El correo electrónico ya está registrado',
        );
      }

      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        throw new NotFoundException('No se encontró el usuario');
      }

      throw error;
    }
  }
}